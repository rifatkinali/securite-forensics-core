// Read S7 messages, the older protocol of Siemens controllers on port 102. See docs/NETWORK.md#siemens-s7.
// The layout follows RFC 1006, RFC 905 and the open S7 reader of Wireshark. No code was copied.
export const S7_PORT = 102;
const AREA = { 0x80: 'P', 0x81: 'I', 0x82: 'Q', 0x83: 'M', 0x84: 'DB', 0x85: 'DI', 0x86: 'L' };
const WIDTH = { 1: 0, 2: 1, 3: 1, 4: 2, 5: 2, 6: 4, 7: 4, 8: 4 };                    // bytes of one value: bit, byte, character, word, whole number, double word, long number, real number
const BLOCKS = { '08': 'OB', '0A': 'DB', '0B': 'SDB', '0C': 'FC', '0D': 'SFC', '0E': 'FB', '0F': 'SFB' };
// Functions that ask for something or belong to a transfer that another command began. Everything else is a command.
const ASKS = new Set([0x04, 0x1b, 0x1c, 0x1d, 0x1e, 0x1f, 0xf0]);
const TESTS = { 7: 'choose values to force', 8: 'change values from the test tool', 9: 'force values', 10: 'set a breakpoint', 11: 'leave the hold state', 12: 'erase the memory', 13: 'stop a test job', 14: 'enable a test job', 15: 'delete a test job', 18: 'replace a test job' };
// Messages of the second kind that only ask: the state of blocks, variables and memory, lists, and the clock. By group and function, null for the whole group.
const LOOKS = { 1: [1, 2, 3, 4, 5, 6, 16, 17, 19, 22], 2: null, 3: null, 4: [1, 2, 3, 5, 6, 9, 11, 12, 13, 14, 16, 17, 18, 19, 22], 6: null, 7: [1, 3] };
const looks = (group, sub) => group in LOOKS && (LOOKS[group] === null || LOOKS[group].includes(sub));
const text = b => Array.from(b, c => (c > 31 && c < 127 ? String.fromCharCode(c) : '?')).join('');
const hex = b => Array.from(b, x => x.toString(16).padStart(2, '0')).join(' ');

// The name of one value as Siemens writes it, such as DB1.DBX0.3, MW10 or Q4.0.
export function nameOf({ area, db, byte, bit, width }, k = 0) {
  const at = byte + k * width, letter = { 0: 'X', 1: 'B', 2: 'W', 4: 'D' }[width], data = area === 'DB' || area === 'DI';
  return `${data ? `${area}${db}.${area}` : area}${data || width ? letter : ''}${at}${width ? '' : `.${bit}`}`;
}

// Length of the next frame, 0 when more bytes are needed, -1 when it is no frame of this kind.
export function frame(b) {
  if (b.length < 7) return b.length && (b[0] !== 3 || b.length > 1 && b[1] !== 0) ? -1 : 0;
  const n = b.readUInt16BE(2);
  return b[0] !== 3 || b[1] !== 0 || n < 7 || b[4] < 2 || b[4] + 5 > n ? -1 : b.length < n ? 0 : n;
}
// The content of one frame, and whether the message ends in it. Null for frames that open or close a connection.
export const content = b => (b[5] === 0xf0 && b[4] === 2 ? { data: b.subarray(7), last: Boolean(b[6] & 0x80) } : null);

// One place in the memory of the controller. Null when it is written in another way, such as by its symbol.
function placeOf(b) {
  if (b.length < 12 || b[0] !== 0x12 || b[1] !== 10 || b[2] !== 0x10 || !(b[3] in WIDTH) || !(b[8] in AREA)) return null;
  const width = WIDTH[b[3]], count = b.readUInt16BE(4), start = b[9] << 16 | b[10] << 8 | b[11];
  if (!count || !width && count > 1 || width && start & 7) return null;
  return { area: AREA[b[8]], db: b.readUInt16BE(6), byte: start >> 3, bit: start & 7, width, kind: b[3], count };
}
const places = (p, n) => { const list = Array.from({ length: n }, (_, i) => placeOf(p.subarray(2 + 12 * i, 14 + 12 * i))); return p.length === 2 + 12 * n && list.every(Boolean) ? list : null; };
// The data parts of a message, each with its return code. Null when the lengths do not fit.
function parts(b, n) {
  const out = [];
  let i = 0;
  for (let k = 0; k < n; k++) {
    if (b.length < i + 4) return null;
    const raw = b.readUInt16BE(i + 2), size = [3, 4, 5].includes(b[i + 1]) ? Math.ceil(raw / 8) : raw, end = i + 4 + size;
    if (b.length < end) return null;
    out.push({ code: b[i], data: b.subarray(i + 4, end) });
    i = end + (size & 1);
  }
  return out;
}
// The values as numbers. Whole numbers with a sign and real numbers are read by the type that the message names.
export function numbers(data, { width, kind, count }) {
  if (!width) return data.length === 1 ? [data[0] & 1] : null;
  if (data.length !== width * count) return null;
  return Array.from({ length: count }, (_, k) => {
    const i = k * width, u = width === 1 ? data[i] : width === 2 ? data.readUInt16BE(i) : data.readUInt32BE(i);
    if (kind === 5) return u << 16 >> 16;
    if (kind === 7) return u | 0;
    if (kind !== 8) return u;
    const view = new DataView(new ArrayBuffer(4)); view.setUint32(0, u);
    const v = Number(view.getFloat32(0).toPrecision(7));
    return Number.isFinite(v) ? v : `not a number (${u.toString(16)})`;
  });
}
const block = s => { const m = /^_?(0[8A-F])(\d{5})[ABP]?$/.exec(s); return m ? `${BLOCKS[m[1]]} ${Number(m[2])}` : s; };

// Read one message. `ask` is a request with its commands, `reply` an answer. Null for messages without either.
export function readS7(b) {
  if (b[0] !== 0x32) return null;
  if (b.length < 10) return { damaged: true };
  const kind = b[1], ref = b.readUInt16BE(4), size = b.readUInt16BE(6), head = kind === 2 || kind === 3 ? 12 : 10;
  if (![1, 2, 3, 7].includes(kind) || b.length < head + size + b.readUInt16BE(8)) return { damaged: true };
  const p = b.subarray(head, head + size), data = b.subarray(head + size, head + size + b.readUInt16BE(8)), fn = p[0];
  const one = (code, more = {}) => ({ code, table: 'device', address: null, count: null, value: null, part: more.part ?? '', text: more.text ?? '' });
  if (kind === 7) {
    if (p.length < 8) return { damaged: true };
    const way = p[5] >> 6, group = p[5] & 63, sub = p[6], key = `u ${ref} ${group} ${sub}`;
    if (way === 2) return { reply: true, key, refused: p.length >= 12 && p.readUInt16BE(10) !== 0, group, sub, command: !looks(group, sub) };
    if (way !== 1) return null;
    if (group === 7 && (sub === 2 || sub === 4)) return { ask: true, key, commands: [one('S7 clock', { text: hex(data.subarray(4, 24)) })] };
    if (group === 1 && sub in TESTS) return { ask: true, key, commands: [one('S7 test', { part: TESTS[sub], text: hex(data.subarray(4, 24)) })] };
    if (group === 6) return { ask: true, key, commands: [], sent: true };              // a program sends a block of data to another one
    if (looks(group, sub)) return { ask: true, key, commands: [] };
    if (group === 5) return { ask: true, key, commands: [one('S7 password')] };           // the content is not shown
    return { ask: true, key, commands: [one('S7 message', { part: `${group}/${sub}`, text: hex(data.subarray(4, 24)) })] };
  }
  const key = `j ${ref}`;
  if (kind !== 1) return { reply: true, key, fn, refused: b[10] !== 0 || b[11] !== 0, command: p.length > 0 && !ASKS.has(fn), parts: () => (fn === 5 ? Array.from(data.subarray(0, p[1]), code => ({ code })) : fn === 4 ? parts(data, p[1]) : null) };
  if (!p.length) return { damaged: true };
  if (fn === 4) return { ask: true, key, fn, commands: [], places: places(p, p[1]) };
  if (ASKS.has(fn)) return { ask: true, key, fn, commands: [], transfer: fn === 0x1b || fn === 0x1c };
  if (fn === 5) {
    const list = places(p, p[1]), found = parts(data, p[1]);
    if (!list || !found) return { ask: true, key, fn, commands: [one('S7 write', { part: hex(p.subarray(2)), text: hex(b.subarray(head, head + 24)) + (b.length > head + 24 ? ' …' : '') })] };
    return { ask: true, key, fn, places: list, commands: list.map((x, i) => {
      const value = numbers(found[i].data, x);
      return { code: 'S7 write', table: x.width ? 'value' : 'bit', address: x.byte, count: x.count, value, s7: x, name: nameOf(x), text: value ? null : hex(found[i].data.subarray(0, 24)), bytes: found[i].data };
    }) };
  }
  if (fn === 0x29) return { ask: true, key, fn, commands: [one('S7 stop')] };
  if (fn === 0x1a) { const name = block(text(p.subarray(9, 9 + (p[8] ?? 0)))); return { ask: true, key, fn, commands: [one('S7 download', { part: name, text: name })] }; }
  if (fn === 0x28 && p.length >= 10) {
    const size2 = p.readUInt16BE(8), list = p.subarray(10, 10 + size2), rest = p.subarray(10 + size2), name = text(rest.subarray(1, 1 + (rest[0] ?? 0)));
    // The names of blocks follow a number and a zero, eight letters each.
    const blocks = ['_INSE', '_DELE', '_IN2'].includes(name) && size2 >= 2 && size2 === 2 + 8 * list[0] ? Array.from({ length: list[0] }, (_, i) => block(text(list.subarray(2 + 8 * i, 10 + 8 * i)))).join(', ') : text(list).trim();
    return { ask: true, key, fn, commands: [one('S7 service', { part: name || '?', text: blocks })] };
  }
  return { ask: true, key, fn, commands: [one('S7 function', { part: fn.toString(16).padStart(2, '0'), text: hex(p.subarray(1, 24)) })] };
}

// What a command does, in words.
const SERVICES = { P_PROGRAM: 'start the controller', _INSE: 'activate program blocks', _IN2: 'activate program blocks', _DELE: 'delete program blocks', _MODU: 'save the memory to the memory card', _GARB: 'compress the memory' };
export const wordsOf = c => ({ 'S7 write': 'write a value', 'S7 stop': 'stop the controller', 'S7 download': 'load a program block into the controller', 'S7 clock': 'set the clock of the controller', 'S7 password': 'give a password to the controller', 'S7 message': c.part?.startsWith('63/') ? 'transfer a file to or from a numerical control' : `message ${c.part} that this tool does not explain`, 'S7 test': c.part, 'S7 service': SERVICES[c.part] ?? `service ${c.part}`, 'S7 function': `function ${c.part}` })[c.code];
// Commands that change how a controller works as a whole. The page names them at the top. Test jobs can also only watch values.
const JOBS = new Set([13, 14, 15, 18].map(x => TESTS[x]));
export const grave = c => c.code === 'S7 stop' || c.code === 'S7 download' || c.code === 'S7 service' && c.part !== '_MODU' && c.part !== '_GARB' || c.code === 'S7 test' && !JOBS.has(c.part);

// The values that a capture showed, byte by byte, so that a bit and the word around it agree. `note` is remember() and `last` recall() of network.mjs.
export function memoryOf(note, last) {
  const bytes = new Map(), bits = new Map(), key = (x, at) => `${x.area}${x.db} ${at}`;
  return {
    keep(x, data, t, read) {
      if (x.width) { for (let i = 0; i < data.length; i++) note(bytes, key(x, x.byte + i), t, data[i], read); return; }
      const v = data[0] & 1, whole = last(bytes, key(x, x.byte), t);
      note(bits, `${key(x, x.byte)}.${x.bit}`, t, v, read);
      if (whole) note(bytes, key(x, x.byte), t, whole.v & ~(1 << x.bit) | v << x.bit, false);
    },
    known(x, t) {
      if (!x.width) {
        const own = last(bits, `${key(x, x.byte)}.${x.bit}`, t), whole = last(bytes, key(x, x.byte), t), time = e => (e ? Math.max(e.t, e.read ?? 0) : -1);
        return [whole && time(whole) >= time(own) ? { t: whole.t, v: whole.v >> x.bit & 1, read: whole.read } : own];
      }
      return Array.from({ length: x.count }, (_, k) => {
        const all = Array.from({ length: x.width }, (_, i) => last(bytes, key(x, x.byte + k * x.width + i), t));
        if (!all.every(Boolean)) return null;
        const data = Buffer.from(all.map(e => e.v));
        return { t: Math.max(...all.map(e => e.t)), v: numbers(data, { ...x, count: 1 })[0], read: all.some(e => e.read === null) ? null : Math.min(...all.map(e => e.read)) };
      });
    }
  };
}
