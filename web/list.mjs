// The form for the list of the ship: check the entries, write the list and the inventory, and open a saved list again. See docs/SHIP_LIST.md.
import { readShip } from '../tools/ship.mjs';

// [key, label, asked in IACS UR E27 section 3.1.1]
export const FIELDS = {
  equipment: [
    ['name', 'Name', true], ['system', 'Belongs to'], ['place', 'Where on board'], ['role', 'On the control network it is'], ['address', 'Network address'],
    ['maker', 'Brand or manufacturer', true], ['model', 'Model or type', true], ['purpose', 'What it does', true], ['interfaces', 'Physical interfaces', true],
    ['system_software', 'Operating system or firmware', true], ['version', 'Version and patch level', true], ['protocols', 'Protocols', true]
  ],
  software: [
    ['installed', 'Installed on', true], ['maker', 'Brand or manufacturer', true], ['model', 'Name or type', true], ['purpose', 'What it does', true],
    ['version', 'Version', true], ['licence', 'Licence and its end', true], ['updates', 'Updates so far', true]
  ],
  registers: [['address', 'Address of the device'], ['unit', 'Unit, behind a gateway'], ['type', 'Kind'], ['number', 'Number'], ['meaning', 'Meaning']],
  work: [['from', 'Begin'], ['to', 'End'], ['zone', 'Clock, offset from UTC'], ['address', 'Computer used'], ['how', 'How'], ['what', 'Who did what']]
};
export const CHOICES = {
  // The functions and systems of IACS UR E26 section 1.3.2.
  system: ['', 'Propulsion', 'Steering', 'Anchoring and mooring', 'Electrical power', 'Fire detection and extinguishing', 'Bilge, ballast and loading computer', 'Watertight integrity and flooding', 'Lighting', 'Other safety system', 'Navigation', 'Communication', 'Connected system outside control'],
  role: ['not known', 'a computer that may give commands', 'a computer that only reads', 'a control device', 'a control device that also commands others', 'something else or not connected'],
  type: ['register', 'output'],
  how: ['on board', 'remote connection']
};
const [UNKNOWN, COMMANDS, READS, DEVICE, BOTH] = CHOICES.role, MARK = '# form ';
const text = x => String(x ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim();
// Quotes and marks at the end would be read as part of the layout of the list.
const last = x => text(x).replaceAll('"', "'").replace(/[;,\s]+$/, '');
const filled = (kind, row) => FIELDS[kind].some(([key]) => !['role', 'type', 'how', 'zone'].includes(key) && text(row[key]));

export const tidy = data => Object.fromEntries(Object.keys(FIELDS).map(kind => [kind, (Array.isArray(data?.[kind]) ? data[kind] : []).filter(r => r && typeof r === 'object').map(r => Object.fromEntries(FIELDS[kind].map(([key]) => {
  const value = text(r[key]);
  return [key, CHOICES[key] && !CHOICES[key].includes(value) ? CHOICES[key][0] : value];
}))).filter(r => filled(kind, r))]));

// The lines of one entry that the report on control commands reads.
function linesOf(kind, r) {
  if (kind === 'equipment') {
    const roles = { [COMMANDS]: ['commands'], [READS]: ['reads'], [DEVICE]: ['device'], [BOTH]: ['device', 'commands'] }[r.role] ?? [];
    return roles.flatMap(role => r.address.split(/[\s,;]+/).filter(Boolean).map(a => role === 'device' ? `device, ${a}, ${last(r.name)}` : `computer, ${a}, ${role}, ${last(r.name)}`));
  }
  if (kind === 'registers') return [`${r.type}, ${r.address}${r.unit ? ` unit ${r.unit}` : ''}, ${r.number}, ${last(r.meaning)}`];
  if (kind === 'work') return [`work, ${r.from.replace('T', ' ')}${r.zone}, ${r.to.replace('T', ' ')}${r.zone}, ${r.address || 'any'}, ${last(r.what)}${r.how === CHOICES.how[1] ? ' (remote connection)' : ''}`];
  return [];
}

// `errors` keep an entry out of the report. `open` is what nobody has filled in yet.
export function check(input) {
  const data = tidy(input), errors = [], open = [], lines = [];
  for (const [kind, rows] of Object.entries(data)) rows.forEach((r, i) => {
    const say = (list, message) => list.push({ kind, row: i, message });
    if (kind === 'equipment') {
      if (!last(r.name)) return say(errors, 'Give it a name.');
      if (r.role === UNKNOWN) say(open, 'Whether it may give commands is not known. The report will treat it as not on the list.');
      else if (linesOf(kind, { ...r, address: 'x' }).length && !r.address) say(open, 'Without its network address the report cannot use it.');
    }
    if (kind === 'registers' && !last(r.meaning)) return say(errors, 'Write what it does.');
    if (kind === 'work' && !last(r.what)) return say(errors, 'Write who did what.');
    if (kind === 'work' && (!r.from || !r.to)) return say(errors, 'Give the begin and the end of the work.');
    const missing = FIELDS[kind].filter(([key, , asked]) => asked && !r[key]).map(([, label]) => label);
    if (missing.length) say(open, 'Not filled in: ' + missing.join(', ') + '.');
    for (const line of linesOf(kind, r)) {
      // The tool itself decides what it can read, also together with the entries before.
      try { readShip([...lines, line].join('\n')); lines.push(line); } catch (e) { say(errors, e.message.replace(/^Line \d+ of the list of the ship: /, '').replace(/^./, c => c.toUpperCase())); }
    }
  });
  return { data, errors, open, lines };
}

export function writeList(input) {
  const { data, errors, lines } = check(input);
  if (errors.length) throw Error('Correct the marked entries first.');
  if (!Object.values(data).some(rows => rows.length)) throw Error('The list is still empty.');
  return `# List of the ship. Confidential, because it shows the network of the ship.
# SECURITE Forensics reads the lines without #. Change the list with the form and not here.
${lines.join('\n')}${lines.length ? '\n' : ''}${MARK}${JSON.stringify({ version: 1, ...data })}\n`;
}

export function openList(source) {
  const rows = String(source).replace(/^\uFEFF/, '').split(/\r?\n/), own = rows.filter(l => l.startsWith(MARK));
  if (own.length !== 1) throw Error('This file was not saved by this form.');
  let stored;
  try { stored = JSON.parse(own[0].slice(MARK.length)); } catch { throw Error('The entries in this file are damaged. Use another copy.'); }
  if (stored?.version !== 1) throw Error('This file comes from another version of the form.');
  const now = check(stored), lines = rows.filter(l => l.trim() && !l.startsWith('#'));
  // Someone may have changed the lines by hand. Then the form and the report would not say the same.
  return { data: now.data, changed: lines.join('\n') !== now.lines.join('\n') };
}

// One table for a spreadsheet. A value that a spreadsheet would take for a formula gets an apostrophe.
export function writeInventory(input, kind) {
  const { data } = check(input), cell = v => `"${(/^[=+\-@]/.test(v) ? "'" + v : v).replaceAll('"', '""')}"`;
  return '\uFEFF' + [FIELDS[kind].map(([, label]) => label), ...data[kind].map(r => FIELDS[kind].map(([key]) => r[key]))].map(row => row.map(cell).join(';')).join('\r\n') + '\r\n';
}

export const EXAMPLE = {
  equipment: [
    { name: 'Engine control room computer', system: 'Propulsion', place: 'Engine control room', role: COMMANDS, address: '10.10.0.2', maker: 'Example Marine', model: 'EM-100', purpose: 'Operates propulsion and pumps', interfaces: '2 network, 4 USB', system_software: 'Windows 10 IoT', version: '21H2', protocols: 'Modbus TCP' },
    { name: 'Propulsion control', system: 'Propulsion', place: 'Engine control room, cabinet 1', role: DEVICE, address: '10.10.0.11', maker: 'Example Marine', model: 'PC-20', purpose: 'Controls the main engine', interfaces: '1 network, 2 serial', system_software: 'Firmware', version: '3.4.1', protocols: 'Modbus TCP' }
  ],
  software: [{ installed: 'Engine control room computer', maker: 'Example Marine', model: 'EM View', purpose: 'Screens and alarms', version: '5.2', licence: 'No end', updates: '2025-12-30 from 5.1 to 5.2' }],
  registers: [{ address: '10.10.0.11', type: 'register', number: '1', meaning: 'Propulsion on or off (1 = on, 0 = off)' }],
  work: [{ from: '2025-12-30 09:00', to: '2025-12-30 12:00', zone: '+00:00', address: '', how: 'on board', what: 'Example Marine, update of EM View' }]
};
