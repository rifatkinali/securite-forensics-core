// Check the import of voyage data recorder exports on synthetic files. Usage: node tools/test-vdr.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { syntheticEvent } from '../examples/event.mjs';
import { LABELS, seal, syntheticVdr } from '../examples/vdr.mjs';
import { importVdr } from './vdr.mjs';

const root = mkdtempSync(join(tmpdir(), 'securite-vdr-'));
let count = 0;
function run(files, options) {
  const folder = join(root, 'in' + ++count), output = join(root, 'out' + count);
  mkdirSync(folder);
  for (const [name, bytes] of files) writeFileSync(join(folder, name), bytes);
  const report = importVdr({ output, folder, ...options });
  return { report, output, log: report.blocks.map(b => readFileSync(join(output, b.name), 'latin1')).join('') };
}
const change = (files, name, edit) => files.set(name, new Uint8Array(Buffer.from(edit(Buffer.from(files.get(name)).toString('latin1')), 'latin1')));
const has = (r, pattern) => assert.ok(r.report.warnings.some(w => pattern.test(w)), String(pattern));
const never = (r, pattern) => assert.ok(!r.report.warnings.some(w => pattern.test(w)), String(pattern));

try {
  // The converted event holds the same lines as the plain log, under the names of the settings.
  const plain = Buffer.from(syntheticEvent().bytes).toString('latin1').replace(/ (\w+): /g, (_, l) => ` ${LABELS[l]}: `) + '\n';
  const files = syntheticVdr(), good = run(files);
  assert.equal(good.log, plain);
  assert.equal(good.report.files.length, 80);
  has(good, /^All 80 files .* agree/);
  has(good, /synthetic sample/);
  assert.equal(good.report.warnings.length, 2);
  for (const f of good.report.files) assert.equal(f.sha256, createHash('sha256').update(files.get(f.name)).digest('hex'));

  // The index leads every line back to its place.
  const lines = good.log.split('\n').slice(0, -1);
  const index = good.report.blocks.flatMap(b => readFileSync(join(good.output, b.name.replace('.log', '.index.tsv')), 'latin1').split('\n').slice(1, -1));
  assert.equal(index.length, lines.length);
  index.forEach((row, i) => {
    const [file, line, byte] = row.split('\t').map(Number), text = Buffer.from(files.get(good.report.files[file - 1].name)).toString('latin1');
    const original = text.split('\n')[line - 1];
    assert.ok(text.startsWith(original, byte) && original.endsWith(lines[i].slice(lines[i].indexOf(': ') + 2)));
  });

  // Track.txt decides whether the day or the month comes first, also across midnight.
  const day = 86400000;
  for (const dayFirst of [true, false]) for (const shift of [36 * day, 36 * day - 7500000]) {
    const r = run(syntheticVdr({ shift, dayFirst }));
    assert.equal(r.report.dates, dayFirst ? 'day first' : 'month first');
    assert.equal(r.log, plain.replace(/^\S+/gm, t => new Date(Date.parse(t) + shift).toISOString()));
  }
  assert.throws(() => run(new Map([...files]).set('Track.txt', Buffer.from(Buffer.from(files.get('Track.txt')).toString().replace(/\d+(?=\r)/g, s => +s + 7200)))), /do not agree with Track\.txt/);

  // A changed file is named. A file with the byte 1A and CRLF has the digest that Windows text reading gives.
  let x = syntheticVdr();
  change(x, 'serial.1.000000002', s => s.replace('HEHDT', 'HEHDM'));
  let r = run(x);
  has(r, /^1 of 80 files .* serial\.1\.000000002\. They may have been changed/);
  never(r, /^All/);
  x = syntheticVdr();
  change(x, 'serial.1.000000003', s => s.replaceAll('\n', '\r\n') + '\x1a rest');
  seal(x);
  r = run(x);
  has(r, /^All 80/);
  has(r, /^1 lines were set aside: Unknown line/);
  assert.equal(r.log, plain);
  const text = Buffer.from(x.get('serial.1.000000003')).toString('latin1').split('\x1a')[0].replaceAll('\r\n', '\n');
  assert.ok(Buffer.from(x.get('VdrCheckList.dat')).includes(createHash('md5').update(text).digest()));
  x = syntheticVdr();
  change(x, 'Track.txt', s => s.replace(/(\d+)(?=\r\n$)/, n => +n + 1));
  has(run(x), /differs from the check file/);
  x = syntheticVdr();
  x.delete('VdrCheckList.dat');
  has(run(x), /no readable list/);

  // Missing blocks, files without a time, steps back, wrong dates and slightly mixed lines.
  x = syntheticVdr();
  x.delete('serial.1.000000004');
  change(x, 'Track.txt', s => s.replace(/^000000005.*\r\n/m, ''));
  r = run(x);
  has(r, /^1 files with messages have no time/);
  has(r, /^1 blocks named/);
  x = syntheticVdr();
  change(x, 'serial.1.000000006', s => { const l = s.split('\n'); [l[0], l[1]] = [l[1], l[0]]; return l.join('\n'); });       // two devices
  assert.equal(run(x).log, plain);
  change(x, 'serial.1.000000006', s => { const l = s.split('\n'); [l[2], l[7]] = [l[7], l[2]]; l[10] = l[10].replace('01/01/2026', '01/01/2025'); l[11] = l[11].replace('01/01/2026', '31/02/2026'); return l.join('\n'); });
  r = run(x);
  has(r, /Time runs backwards/);
  has(r, /Time far from its block/);
  has(r, /Invalid time/);
  assert.equal(r.log.split('\n').length + readFileSync(join(r.output, 'set-aside.tsv'), 'latin1').split('\n').length - 2, plain.split('\n').length);

  // A single carriage return inside a line. The next lines keep their place, and the text after it is set aside.
  x = syntheticVdr();
  change(x, 'serial.1.000000001', s => s.replace(/(\$[^\n]*)\n/, '$1\r$HEROT,0.0,A*2B\n'));
  r = run(x);
  has(r, /^1 single carriage returns stand inside lines/);
  has(r, /^1 lines were set aside: Unknown line/);
  assert.equal(r.log, plain);
  const [file, line, byte] = readFileSync(join(r.output, r.report.blocks[0].name.replace('.log', '.index.tsv')), 'latin1').split('\n')[3].split('\t').map(Number), source = Buffer.from(x.get(r.report.files[file - 1].name)).toString('latin1');
  assert.ok(source.slice(byte).split('\n')[0].endsWith(r.log.split('\n')[2].split(': ')[1]));
  assert.equal(source.slice(0, byte).split(/[\r\n]/).length, line);

  // A name that changes during the recording is not used. The number of the input stays.
  x = syntheticVdr();
  change(x, 'configure.1.000000009', s => s.replace('GPS 1', 'Log'));
  assert.ok(run(x).report.sources.some(s => s.label === 'Port.c9-41'));

  // Other types and other folders.
  assert.ok(!run(syntheticVdr(), { types: ['HDT'] }).log.includes('RMC'));
  assert.throws(() => run(syntheticVdr(), { types: ['ZDA'] }), /No sentence/);
  assert.throws(() => run(new Map([['a.txt', Buffer.from('x')]])), /not a supported export/);
  x = syntheticVdr();
  for (const name of x.keys()) if (name.startsWith('serial.')) x.set(name, Buffer.from('other layout\n'));
  assert.throws(() => run(x), /unknown layout/);
  assert.deepEqual(readdirSync(root).filter(n => n === 'out' + count), []);
  console.log('Recorder import: names, places, date order, digests, missing blocks, set-aside lines, carriage returns and refusals pass.');
} finally { rmSync(root, { recursive: true, force: true }); }
