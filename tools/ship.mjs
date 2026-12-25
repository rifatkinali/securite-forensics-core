// Read the list of a ship: which computers may give commands, what the registers do and when work was done. See docs/NETWORK.md#the-list-of-the-ship.
import { createHash } from 'node:crypto';
import { readMoment } from './events.mjs';

const ADDRESS = /^(\d{1,3}(\.\d{1,3}){3}|[0-9a-f]{1,4}(:[0-9a-f]{1,4}){7})$/;
const HELP = {
  computer: 'computer, ADDRESS, commands or reads, NAME', device: 'device, ADDRESS, NAME', register: 'register, DEVICE ADDRESS or DEVICE ADDRESS unit N, NUMBER, MEANING',
  output: 'output, DEVICE ADDRESS or DEVICE ADDRESS unit N, NUMBER, MEANING', work: 'work, BEGIN, END, ADDRESS or any, WHAT WAS DONE'
};
const FIELDS = { computer: 4, device: 3, register: 4, output: 4, work: 5 };

// Drawings may fill the parts of an address with zeros, such as 010.010.000.002. The capture has none.
const plain = a => a.toLowerCase().replace(/(^|[.:])0+(?=[0-9a-f])/g, '$1');

// The meaning of one register or output. Behind one address there may be several units. Then only an entry that names the unit counts.
export const meaningOf = (places, units, server, unit, table, address) => places.get(`${server} unit ${unit} ${table} ${address}`) ?? (units.length > 1 ? undefined : places.get(`${server} ${table} ${address}`));

// The name of a place in a Siemens controller, such as DB1.DBX0.3, M10.4 or QW4. German lists write E for an input and A for an output.
const siemens = s => { const n = s.toUpperCase().replace(/\s+/g, '').replace(/^E(?=[BWD]?\d)/, 'I').replace(/^A(?=[BWD]?\d)/, 'Q'); return /^(D[BI]\d{1,5}\.D[BI](X\d{1,5}\.[0-7]|[BWD]\d{1,5})|P?[IQM]?(\d{1,5}\.[0-7]|[BWD]\d{1,5}))$/.test(n) ? n : null; };

// Fields of one line. A field in quotes may hold the separator, as spreadsheets write it.
const divide = (line, mark) => {
  const out = [];
  for (let rest = line; rest !== null;) {
    const quoted = /^\s*"((?:[^"]|"")*)"\s*(?=[,;]|$)/.exec(rest), end = quoted ? quoted[0].length : rest.indexOf(mark) < 0 ? rest.length : rest.indexOf(mark);
    out.push((quoted ? quoted[1].replaceAll('""', '"') : rest.slice(0, end)).trim());
    rest = end < rest.length ? rest.slice(end + 1) : null;
  }
  return out;
};

// One entry in each line. The last field may contain commas. Lines that start with # are remarks.
export function readShip(text) {
  if (/^(PK\x03\x04|\xd0\xcf|\ufffd\ufffd\x11)/.test(text)) throw Error('The list of the ship is a spreadsheet or document. Save it as text or CSV first.');
  const ship = { sha256: createHash('sha256').update(Buffer.from(text)).digest('hex'), computers: new Map(), devices: new Map(), places: new Map(), works: [] };
  for (const [i, raw] of text.replace(/^\uFEFF/, '').split(/\r?\n/).entries()) {
    let end = raw.length;
    while (end && /[;,\s]/.test(raw[end - 1])) end--;
    const line = raw.slice(0, end).trim();
    if (!line || /^"?#/.test(line)) continue;
    const fail = why => { throw Error(`Line ${i + 1} of the list of the ship: ${why}`); };
    const mark = /^[^,;]*;/.test(line) ? ';' : ',', all = divide(line, mark), kind = all[0].toLowerCase();
    if (!Object.hasOwn(FIELDS, kind)) fail(`it must start with ${Object.keys(FIELDS).join(', ')}.`);
    const n = FIELDS[kind], f = [...all.slice(1, n - 1), all.slice(n - 1).join(mark + ' ')], name = f.at(-1);
    if (all.length < n || f.some(x => !x)) fail(`write it as “${HELP[kind]}”.`);
    const address = a => { a = plain(a); if (!ADDRESS.test(a) || a.includes('.') && a.split('.').some(x => +x > 255)) fail(`“${a}” is not an address as the report prints it.`); return a; };
    const once = (map, key, value) => { if (map.has(key)) fail('this entry is there twice.'); map.set(key, value); };
    if (kind === 'computer') {
      if (!/^(commands|reads)$/i.test(f[1])) fail('write “commands” if this computer may give commands, or “reads” if it only asks for values.');
      once(ship.computers, address(f[0]), { name, commands: f[1].toLowerCase() === 'commands' });
    } else if (kind === 'device') once(ship.devices, address(f[0]), { name });
    else if (kind === 'work') {
      const [from, to] = [0, 1].map(k => { try { return Number(readMoment(f[k].replace(/ (?=(Z|[+-]\d\d:\d\d)$)/, ''))) / 1e9; } catch (e) { return fail(e.message); } });
      if (to < from) fail('the work ends before it begins.');
      ship.works.push({ from, to, address: /^any$/i.test(f[2]) ? null : address(f[2]), what: name });
    } else {
      const own = siemens(f[1]);
      if (own) { once(ship.places, `${address(f[0].replace(/\s+unit\s+\d+$/i, ''))} s7 ${own}`, name); continue; }
      if (!/^\d{1,5}$/.test(f[1]) || +f[1] > 65535) fail('the number of a register is 0 to 65535, or a place in a Siemens controller such as DB1.DBX0.3.');
      const [, device, unit] = /^(.*?)(?:\s+unit\s+(\d{1,3}))?$/i.exec(f[0]);
      if (+unit > 255) fail('the unit of a device is 0 to 255.');
      once(ship.places, `${address(device)}${unit === undefined ? '' : ` unit ${+unit}`} ${kind === 'output' ? 'coil' : 'register'} ${+f[1]}`, name);
    }
  }
  if (!ship.computers.size && !ship.devices.size && !ship.places.size && !ship.works.length) throw Error('The list of the ship is empty.');
  return ship;
}

// Compare everyone who gave a command with the list. `sent` holds the seconds of the commands by sender.
export function compareShip(ship, sent, from, to) {
  return [...sent].map(([address, times]) => {
    const entry = ship.computers.get(address), near = times.filter(t => t >= from && t <= to), works = ship.works.filter(w => (w.address === null || w.address === address) && near.some(t => t >= w.from && t <= w.to));
    const open = near.filter(t => !works.some(w => t >= w.from && t <= w.to));
    return { address, name: entry?.name ?? ship.devices.get(address)?.name ?? null, status: !ship.computers.size ? 'no-list' : !entry ? (ship.devices.has(address) ? 'device' : 'unlisted') : entry.commands ? 'allowed' : 'reads-only', commands: near.length, first: near[0] ?? null, works: works.map(w => w.what), outsideWork: open.length };
  }).filter(x => x.commands);
}

// A list to fill in, with the addresses and places that the capture holds.
export function shipTemplate(d) {
  const givers = new Set(d.senders.map(s => s.address)), devices = d.devices.map(x => x.address), computers = [...new Set([...givers, ...d.contacts.map(c => c.client)])];
  const named = p => { const units = d.devices.find(x => x.address === p.server)?.units ?? []; return units.length > 1 || ![0, 1, 255].includes(p.unit); };
  const places = [...new Set(d.places.map(p => `${p.table === 'coil' || p.table === 'bit' ? 'output' : 'register'}, ${p.server}${named(p) ? ` unit ${p.unit}` : ''}, ${p.address}`))];
  return `# List of the ship. Fill it in from the drawings and records of the ship, not from the capture.
# The addresses below were found in the capture. That does not mean that they belong there. Remove a computer that nobody knows.
# Replace every “?”. Lines that start with # are not read.

# Computers. Write “commands” if the computer may give commands, or “reads” if it only asks for values.
${computers.map(a => `# computer, ${a}, ?, ?`).join('\n')}

# Control devices
${devices.map(a => `# device, ${a}, ?`).join('\n')}

# What the registers and outputs do. The list of the yard or the maker tells it. The numbers start at 0, many lists start at 1. Places in a Siemens controller have the names of its program.
# Several devices can share one address and differ by their unit. Then the unit stands after the address, such as 10.10.0.11 unit 7.
${places.slice(0, 200).map(p => `# ${p}, ?`).join('\n')}

# Work on the control system, with the offset of the clock. Write “any” instead of an address if the computer is not known.
# work, 2026-03-14 09:00+03:00, 2026-03-14 12:30+03:00, any, Service visit of the maker
`;
}
