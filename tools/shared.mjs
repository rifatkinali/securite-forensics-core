// Rules used by the tools.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..'));
// Below the core limits per session and file.
const LIMITS = { sentences: 99000, lines: 240000, bytes: 31 * 1024 * 1024 };
const LENGTHS = [1440, 720, 480, 360, 240, 180, 120, 60, 30, 10, 5, 1];                       // minutes

// Printed in every report and equal to the version in CITATION.cff. The core in core/ has a version of its own.
export const VERSION = '0.10.0';
// A set-aside line as it is written in a table. Signs that a spreadsheet would run as a formula are written as codes too.
export const visible = s => s.replace(/^[=+@-]|[^ -~]|\\/g, c => '\\x' + c.charCodeAt(0).toString(16).padStart(2, '0'));
// For the terminal. The name of a file can hold control characters.
export const printable = s => s.replace(/[\x00-\x1f\x7f-\x9f]/g, '?');
export const COMPARED = ['GGA', 'RMC', 'HDT', 'THS'];                                      // the types that the core compares
export const EVENT_TYPES = ['RSA', 'ROR', 'HTD', 'ETL', 'RPM', 'PRC', 'TRC', 'TRD', 'ALR', 'ALF'];   // read by events.mjs
export const DEFAULT_TYPES = [...COMPARED, ...EVENT_TYPES];
// The files below a folder, for a message only. Folders that cannot be opened are passed over, and a large disk is not read to its end.
export function below(folder, limit = 20000) {
  const found = [], open = [folder];
  while (open.length && found.length < limit) {
    const own = open.shift();
    try { for (const e of readdirSync(own, { withFileTypes: true })) (e.isDirectory() ? open : found).push(join(own, e.name)); } catch { /* closed */ }
  }
  return found;
}
export const add = (map, key, n = 1) => map.set(key, (map.get(key) ?? 0) + n);

// Only these sentences count towards the limit of the core for comparisons.
const COUNTED = new RegExp('\\$[A-Z]{2}(?:' + COMPARED.join('|') + '),', 'g');
export const compared = text => text.match(COUNTED)?.length ?? 0;

export function typePattern(types, flags = '') {
  if (!types.length || types.some(t => !/^([A-Z]{2})?[A-Z]{3}$/.test(t))) throw Error('Types are three letters, or five with the talker.');
  return new RegExp('\\$(' + types.map(t => t.length === 3 ? '[A-Z]{2}' + t : t).join('|') + '),', flags);
}

// Divide the text between two line feeds at every single carriage return, because the core ends a line there. Carriage returns at the edges
// belong to the line end and are left out. Yields [text, offset] once for an empty line and otherwise for every part that holds text.
export function* atReturns(line) {
  const parts = [...line.matchAll(/[^\r]+/g)];
  if (!parts.length) yield ['', 0];
  for (const p of parts) yield [p[0], p.index];
}

// Results stay outside the repository. Nothing is created here.
export function outside(path) {
  const output = resolve(path);
  let parent = output;
  while (!existsSync(parent)) parent = dirname(parent);
  const real = realpathSync(parent);
  if (real === ROOT || real.startsWith(ROOT + sep)) throw Error('Choose an output folder outside the repository.');
  return output;
}

// A new or empty folder.
export function outputFolder(path) {
  const output = outside(path);
  if (existsSync(output) && readdirSync(output).length) throw Error('The output folder is not empty. Nothing was changed.');
  return output;
}

// Longest block that keeps every part within the core limits. `slots` maps a minute to its totals.
export function blockLength(slots) {
  const length = LENGTHS.find(n => {
    const blocks = new Map();
    for (const [minute, s] of slots) {
      const key = Math.floor(minute / n);
      if (!blocks.has(key)) blocks.set(key, {});
      for (const k in s) blocks.get(key)[k] = (blocks.get(key)[k] ?? 0) + s[k];
    }
    return [...blocks.values()].every(b => Object.keys(LIMITS).every(k => (b[k] ?? 0) <= LIMITS[k]));
  });
  if (!length) throw Error('One minute exceeds the core limits. Request fewer types.');
  return length;
}
export function blockName(key, length) {
  const t = new Date(key * length * 60000).toISOString();
  return t.slice(0, 13) + t.slice(14, 16);
}

// Write logs of `length` minutes, each with an index back to the original files. Lines arrive in the order of time.
export function blockWriter(output, length) {
  const blocks = [];
  let key = null, text = [], index = [];
  const flush = () => {
    if (key === null) return;
    const name = blockName(key, length), bytes = Buffer.from(text.join(''), 'latin1');
    writeFileSync(join(output, name + '.log'), bytes, { flag: 'wx' });
    writeFileSync(join(output, name + '.index.tsv'), 'source\tline\tbyte\n' + index.join('\n') + '\n', { flag: 'wx' });
    blocks.push({ name: name + '.log', lines: text.length, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
  };
  return {
    add(minute, line, place) {
      if (/[\r\n]/.test(line.slice(0, -1))) throw Error('A line of the log would end twice, so the index would be wrong. Nothing more was written.');
      const now = Math.floor(minute / length);
      if (now !== key) { flush(); key = now; text = []; index = []; }
      text.push(line);
      index.push(place);
    },
    close() { flush(); return blocks; }
  };
}

export function writeReport(output, columns, asides, report) {
  mkdirSync(output, { recursive: true });
  const path = join(output, 'set-aside.tsv');
  writeFileSync(path, columns + '\n', { flag: 'wx' });
  for (let i = 0; i < asides.length; i += 10000) appendFileSync(path, asides.slice(i, i + 10000).join('\n') + '\n');
  writeFileSync(join(output, 'import.json'), JSON.stringify(report, null, 1) + '\n', { flag: 'wx' });
}

// Run `main` with parsed options when the file is started directly.
export function command(url, valued, main) {
  if (!process.argv[1] || url !== pathToFileURL(realpathSync(process.argv[1])).href) return;
  try {
    const options = {}, rest = [];
    for (const a of process.argv.slice(2)) {
      const m = /^--([a-z]+)(?:=(.+))?$/.exec(a);
      if (!m) rest.push(a);
      else if (!(m[1] in valued) || valued[m[1]] !== (m[2] !== undefined)) throw Error('Unknown option ' + a);
      else options[m[1]] = m[1] === 'types' ? m[2].split(',') : m[2] ?? true;
    }
    main(rest, options);
  } catch (error) {
    console.error(error.message.split('\n').map(printable).join('\n'));
    process.exitCode = 1;
  }
}
