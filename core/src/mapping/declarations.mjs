import {key} from './path.mjs';

// The caller hashes the original bytes and supplies a separately entered vessel alias.
export function readDeclaration(bytes, sha256, vessel) {
  function check(ok, message) {
    if (!ok) throw Error(message);
  }

  function readMap() {
    check(bytes instanceof Uint8Array && bytes.byteLength > 0 && bytes.byteLength <= 1048576,
      'Choose a non-empty source map up to 1 MiB.');
    let text, value;
    try {
      text = new TextDecoder('utf-8', {fatal:true}).decode(bytes);
      value = JSON.parse(text);
    } catch {
      throw Error('Use valid UTF-8 JSON for the source map.');
    }

    // JSON.parse accepts repeated keys. On syntactically valid JSON, every colon
    // outside a string follows a key. Compare decoded names in their own object.
    const objects = [];
    let lastString;
    for (const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}:]/g)) {
      if (token === '{') {
        check(objects.length < 3, 'Unexpected nested object in source map.');
        objects.push(new Set());
      } else if (token === '}') {
        objects.pop();
      } else if (token === ':') {
        const keys = objects.at(-1), name = JSON.parse(lastString);
        check(!keys.has(name), 'Duplicate JSON field in source map.');
        keys.add(name);
      } else lastString = token;
    }
    return value;
  }

  const matches = (x, re) => typeof x === 'string' && re.test(x);
  const isId = x => matches(x, /^[A-Za-z0-9_.-]{1,64}$/);
  const isObject = x => x !== null && typeof x === 'object' && !Array.isArray(x);
  function fields(x, required, where) {
    check(isObject(x) && Object.keys(x).length === required.length && required.every(k => Object.hasOwn(x,k)),
      'Invalid fields in ' + where + '. Expected ' + required.join(', ') + '.');
  }
  function description(x, where) {
    check(typeof x === 'string' && x.length > 0 && x.length <= 320 && x === x.trim() &&
      Array.from(x).length <= 160 && !/[\p{C}\p{Zl}\p{Zp}]/u.test(x),
      'Use 1–160 printable characters with no leading or trailing space for ' + where + '.');
  }
  function instant(x, where) {
    const m = typeof x === 'string' && /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?Z$/.exec(x);
    const ms = m ? Date.parse(m[1]+'Z') : NaN;
    check(Number.isFinite(ms) && new Date(ms).toISOString().slice(0,19) === m[1],
      'Use a valid UTC timestamp ending in Z for ' + where + '.');
    return BigInt(ms) * 1000000n + BigInt((m[2] || '').padEnd(9,'0'));
  }

  // Match the exact transport notation in channels/pcap.js, including VLAN order.
  function validFlow(flow) {
    if (typeof flow !== 'string') return false;
    const m = /^(?:VLAN (\d{1,4})(?:\/(\d{1,4}))? \/ )?((?:\d{1,3}\.){3}\d{1,3}):(\d{1,5}) → ((?:\d{1,3}\.){3}\d{1,3}):(\d{1,5})$/.exec(flow);
    const canonical = (s, max) => String(Number(s)) === s && Number(s) <= max;
    return m && (!m[1] || canonical(m[1],4095)) && (!m[2] || canonical(m[2],4095)) &&
      [m[3],m[5]].every(ip => ip.split('.').every(n => canonical(n,255))) &&
      canonical(m[4],65535) && canonical(m[6],65535);
  }
  function validPath({header, layout, origin}) {
    if (!matches(header,/^(?!P)[A-Z]{2}(RMC|GGA|HDT|THS)$/) ||
        typeof layout !== 'string' || !isObject(origin)) return false;
    if (!Object.keys(origin).every(k => ['flow','object','port','s'].includes(k))) return false;
    const {flow,object,port,s} = origin;
    const base = layout.replace(/ \+ TAG$/, '');
    if (s !== undefined && (base === layout || !matches(s,/^[A-Za-z0-9_.-]{1,48}$/))) return false;
    if (base === 'UDP' || base === 'UdPbC')
      return validFlow(flow) && object === undefined && port === undefined;
    if (flow !== undefined) return false;
    if (base === 'ISO Z + port')
      return matches(port,/^(COM\d{1,5}|UDP|TCP)$/) && (object === undefined || isId(object));
    if (port !== undefined) return false;
    if (base === 'ISO Z + object') return matches(object,/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/);
    return base === 'ISO Z' && object === undefined && s !== undefined;
  }
  check(matches(sha256,/^[a-f0-9]{64}$/), 'Missing source map SHA-256.');
  const declaration = readMap();
  const v2 = declaration?.schema === 'SECURITE-SM1/2';
  fields(declaration, ['schema','vessel','revision','basis','validFrom','validUntil','devices','multiplexers','rules',...(v2 ? ['receivers'] : [])], 'source map');
  check(v2 || declaration.schema === 'SECURITE-SM1/1', 'Expected SECURITE-SM1/1 or SECURITE-SM1/2.');
  check(isId(vessel) && declaration.vessel === vessel, 'Check the vessel alias against the recording and source map.');
  description(declaration.revision, 'revision');
  description(declaration.basis, 'basis');
  const start = instant(declaration.validFrom, 'validFrom');
  const end = instant(declaration.validUntil, 'validUntil');
  check(start < end, 'validUntil must be later than validFrom.');

  function collection(name, required, validate) {
    const entries = declaration[name], ids = new Set();
    check(Array.isArray(entries) && entries.length <= 1024, 'Use an array of up to 1,024 entries for ' + name + '.');
    for (const [index, entry] of entries.entries()) {
      const where = name + '[' + index + ']';
      fields(entry, required, where);
      check(isId(entry.id) && !ids.has(entry.id), 'Invalid or duplicate ID in ' + where + '.');
      ids.add(entry.id);
      validate(entry, where);
    }
    return ids;
  }
  const labels = (entry, where) => description(entry.label, where + '.label');
  const devices = collection('devices', ['id','label'], labels);
  const muxes = collection('multiplexers', ['id','label'], labels);
  const receivers = v2 && collection('receivers', ['id','label'], labels);
  const index = new Map();
  collection('rules', ['id','header','layout','origin','device','multiplexer',...(v2 ? ['receiver'] : [])], (r, where) => {
    if (v2) check(r.receiver === null || receivers.has(r.receiver), 'Unknown receiver in ' + where + '.');
    check(validPath(r), 'Use an exact observed MC1 header, layout and origin in ' + where + '.');
    check(r.device === null || devices.has(r.device), 'Unknown device in ' + where + '.');
    check(r.multiplexer === null || muxes.has(r.multiplexer), 'Unknown multiplexer in ' + where + '.');
    const k = key(r);
    if (!index.has(k)) index.set(k, []);
    index.get(k).push(r);
  });

  return {declaration, index, start, end, v2, sha256, vessel};
}
