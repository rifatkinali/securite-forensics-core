// Check the log import on synthetic logger files. Writes to a temporary folder only.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { analyzeSession } from '../core/src/index.mjs';
import { importLogs } from './import.mjs';
import { render } from './report-page.mjs';

const root = mkdtempSync(join(tmpdir(), 'securite-import-'));
let folders = 0;
const fresh = () => join(root, 'out' + ++folders);
const put = (name, rows, end = '\r\n') => {
  const path = join(root, name);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, rows.join(end) + end, 'latin1');
  return path;
};
const sentence = body => '$' + body + '*' + [...body].reduce((x, c) => x ^ c.charCodeAt(0), 0).toString(16).toUpperCase().padStart(2, '0');
const heading = v => sentence(`HEHDT,${v.toFixed(2)},T`), two = n => String(n).padStart(2, '0');
const names = folder => readdirSync(folder).sort();

try {
  // Three logger formats, one of them in two files with the later file first by name.
  const scs = [], nav = [], iso = [];
  for (let s = 0; s < 40; s++) {
    scs.push(`07/18/2023,00:00:${two(s)}.100,${heading(100 + s / 10)}`);
    nav.push(`NAV 2023/07/18 03:00:${two(s)}.200 GYRO ${heading(100.05 + s / 10)}`);
    iso.push(`2023-07-18T00:00:${two(s)}.300400Z ${heading(100.1 + s / 10)}`);
  }
  nav.splice(5, 0, 'NAV 2023/07/18 03:00:04.900 GYRO $GPZDA,000004.90,18,07,2023,,*00');
  put('nav/a.log', nav.slice(20));
  put('nav/b.log', nav.slice(0, 20));
  const a = put('scs.raw', scs), c = put('iso.txt', iso, '\n');

  assert.throws(() => importLogs({ output: fresh(), sources: [{ label: 'A', path: a }] }), /time zone/);
  let out = fresh();
  let r = importLogs({ output: out, sources: [{ label: 'A', path: a }, { label: 'C', path: c }], zone: '+00:00' });
  assert.deepEqual(names(out), ['2023-07-18T0000.index.tsv', '2023-07-18T0000.log', 'import.json', 'set-aside.tsv']);
  assert.deepEqual([r.warnings, r.blocks[0].lines, r.blockMinutes], [[], 80, 1440]);
  const bytes = readFileSync(join(out, r.blocks[0].name));
  const { report } = await analyzeSession({ files: [{ name: 'log', bytes }], selection: { left: 1, right: 2, windowMs: 500 } });
  assert.equal(report.comparison.matched, 40);
  assert.ok(Math.abs(report.comparison.distance[1] - 0.1) < 1e-9 && Math.abs(report.comparison.deltaMs[1] - 200.4) < 1e-9);

  // The index leads from each log line to the original bytes.
  const raw = r.sources.flatMap(s => s.files).map(f => readFileSync(join(root, f.name), 'latin1'));
  const index = readFileSync(join(out, '2023-07-18T0000.index.tsv'), 'latin1').trim().split('\n').slice(1);
  bytes.toString('latin1').trim().split('\n').forEach((line, i) => {
    const [file, number, byte] = index[i].split('\t').map(Number), text = line.split(': ')[1];
    assert.ok(raw[file - 1].slice(byte).split(/\r?\n/)[0].endsWith(text));
    assert.equal(raw[file - 1].slice(0, byte).split('\n').length, number);
  });

  // The offset is removed from local logger time only, and file order follows the recorded time.
  out = fresh();
  r = importLogs({ output: out, sources: [{ label: 'B', path: join(root, 'nav') }, { label: 'C', path: c }], zone: '+03:00' });
  assert.deepEqual(r.sources[0].files.map(f => f.name), ['b.log', 'a.log']);
  assert.deepEqual([r.sources[0].first, r.sources[1].first], ['2023-07-18T00:00:00.200Z', '2023-07-18T00:00:00.300400Z']);
  assert.deepEqual(r.sources[0].files[0].otherSentences, { GPZDA: 1 });
  r = importLogs({ output: fresh(), sources: [{ label: 'B', path: join(root, 'nav') }], zone: '+05:30' });
  assert.equal(r.sources[0].first, '2023-07-17T21:30:00.200Z');

  const mixed = put('mixed.log', [nav[0], nav[1].replace(' GYRO ', ' GYRO2 ')]);
  r = importLogs({ output: fresh(), sources: [{ label: 'B', path: mixed }], zone: '+00:00' });
  assert.match(r.warnings[0], /joins 2 logger device names: GYRO, GYRO2/);

  // The text of a recorder names a channel in each line. Every channel is a device of its own, also when one file holds them all.
  const mix = Array.from({ length: 40 }, (_, s) => [`2023/07/18 00:00:${two(s)}.100,33,${heading(100 + s / 10)}`, `2023/07/18 00:00:${two(s)}.300,02,${heading(100.2 + s / 10)}`, `2023/07/18 00:00:${two(s)}.400,02,!AIVDM,1,1,,A,x,0*00`]).flat();
  out = fresh();
  const dd = put('dd/230718,000000,DD,0000000.txt', mix);
  r = importLogs({ output: out, sources: [{ label: 'VDR', path: dd }], zone: '+00:00' });
  assert.deepEqual([r.sources[0].files[0].kept, r.sources[0].files[0].otherSentences, r.sources[0].files[0].formats], [80, { AIVDM: 40 }, ['YYYY/MM/DD']]);
  assert.match(r.warnings.join(), /each channel is a device of its own: VDR_02, VDR_33\./);
  const told = readFileSync(join(out, r.blocks[0].name), 'latin1').split('\n');
  assert.deepEqual(told.slice(0, 2), ['2023-07-18T00:00:00.100Z VDR_33: ' + heading(100), '2023-07-18T00:00:00.300Z VDR_02: ' + heading(100.2)]);
  assert.deepEqual((await analyzeSession({ files: [{ name: 'log', bytes: readFileSync(join(out, r.blocks[0].name)) }] })).view.groups.map(g => g.data.length), [40, 40]);
  assert.throws(() => importLogs({ output: fresh(), sources: [{ label: 'VDR', path: dd }] }), /time zone/);
  assert.throws(() => importLogs({ output: fresh(), sources: [{ label: 'VDR', path: dd }, { label: 'VDR_33', path: c }], zone: '+00:00' }), /VDR_33, which is used by another source/);
  assert.throws(() => importLogs({ output: fresh(), sources: [{ label: 'V'.repeat(63), path: dd }], zone: '+00:00' }), /too long/);

  // A blank between date and time and a comma after it, with or without parts of a second.
  r = importLogs({ output: out = fresh(), sources: [{ label: 'S', path: put('blank.log', [`2023-07-18 00:00:01, ${heading(1)}`, `2023-07-18 00:00:02.007, ${heading(2)}`, '2023-07-18 00:00:03, logger started']) }], zone: '+00:00' });
  assert.deepEqual([r.sources[0].files[0].formats, r.sources[0].files[0].setAside], [['YYYY-MM-DD'], { 'No supported time prefix': 1 }]);
  assert.equal(readFileSync(join(out, r.blocks[0].name), 'latin1'), `2023-07-18T00:00:01Z S: ${heading(1)}\n2023-07-18T00:00:02.007Z S: ${heading(2)}\n`);
  assert.throws(() => importLogs({ output: fresh(), sources: [{ label: 'S', path: join(root, 'blank.log') }] }), /time zone/);

  // T alone does not mean UTC. Convert the local line across midnight and leave the Z line as recorded.
  const local = `2023-07-18T00:00:01, ${heading(1)}`, utc = `2023-07-17T21:00:01.007Z ${heading(2)}`;
  const sources = [{ label: 'S', path: put('local.log', [local, utc, '2023-07-18T00:00:02, logger started']) }];
  assert.throws(() => importLogs({ output: fresh(), sources }), /time zone/);
  r = importLogs({ output: out = fresh(), sources, zone: '+03:00' });
  assert.deepEqual(r.sources[0].files[0].setAside, { 'No supported time prefix': 1 });
  assert.equal(readFileSync(join(out, '2023-07-17T0000.log'), 'latin1'), `2023-07-17T21:00:01Z S: ${heading(1)}\n2023-07-17T21:00:01.007Z S: ${heading(2)}\n`);
  assert.equal(readFileSync(join(out, '2023-07-17T0000.index.tsv'), 'latin1'), `source\tline\tbyte\n1\t1\t0\n1\t2\t${local.length + 2}\n`);

  // One embedded NUL must not prevent the core from reading either neighbour.
  const damaged = '2023-07-18T00:00:02, $HEHDT,1\0.4,T*00';
  const after = `2023-07-18T00:00:03.100,${heading(3)}`;
  r = importLogs({ output: out = fresh(), sources: [{ label: 'S', path: put('nul.log', [local, damaged, after]) }], zone: '+00:00' });
  assert.deepEqual(r.sources[0].files[0].setAside, { 'NUL byte in sentence': 1 });
  const review = readFileSync(join(out, 'set-aside.tsv'), 'latin1').trim().split('\n');
  assert.equal(review[1], `1\t2\t${local.length + 2}\tNUL byte in sentence\t${damaged.replace('\0', '\\x00')}`);
  const kept = readFileSync(join(out, r.blocks[0].name));
  assert.equal((await analyzeSession({ files: [{ name: 'log', bytes: kept }] })).report.counts.eligible, 2);
  assert.equal(readFileSync(join(out, '2023-07-18T0000.index.tsv'), 'latin1'), `source\tline\tbyte\n1\t1\t0\n1\t3\t${local.length + damaged.length + 4}\n`);

  // Nothing is dropped without a record.
  const odd = [...iso.slice(0, 10), iso[4], '2023-07-18T00:00:60.000Z ' + heading(1), '2023-02-30T00:00:00Z ' + heading(1), 'power\x01loss', ...iso.slice(10),
    '2023-07-18T00:01:00Z $HEHDT,12.3'];
  out = fresh();
  r = importLogs({ output: out, sources: [{ label: 'C', path: put('odd.txt', odd) }] });
  const aside = readFileSync(join(out, 'set-aside.tsv'), 'latin1').trim().split('\n').slice(1).map(x => x.split('\t'));
  assert.deepEqual(aside.map(x => [x[1], x[3]]), [['11', 'Time runs backwards'], ['13', 'Invalid time'], ['14', 'No supported time prefix']]);
  assert.equal(aside[2][4], 'power\\x01loss');
  assert.deepEqual([r.sources[0].files[0].kept, r.sources[0].files[0].second60, r.warnings.length], [42, 1, 4]);
  assert.match(r.warnings[0], /by up to 5\.000 s/);
  const file = r.sources[0].files[0];
  assert.equal(file.kept + Object.values(file.setAside).reduce((x, y) => x + y) + Object.values(file.otherSentences).reduce((x, y) => x + y, 0), odd.length);

  // A single carriage return ends a line for the core. The import does the same, so every line of the log keeps its place.
  const broken = [];
  for (let s = 0; s < 50; s++) broken.push(`${iso[0].slice(0, 17)}${two(s)}.000Z ${heading(s < 30 ? 90 : 120)}${s === 10 || s === 20 ? '\r' + sentence('HEROT,0.0,A') : s === 5 ? '\r' : ''}`);
  broken[40] = '\r' + broken[40].replace('HEHDT', 'HEH\rDT');
  const path = put('broken.txt', broken), original = readFileSync(path, 'latin1');
  out = fresh();
  r = importLogs({ output: out, sources: [{ label: 'G', path }] });
  assert.deepEqual([r.sources[0].files[0].kept, r.sources[0].files[0].cuts, r.sources[0].files[0].setAside], [49, 3, { 'No supported time prefix': 3 }]);
  assert.ok(r.warnings.some(w => /has 3 single carriage returns inside its lines/.test(w)));
  const log = readFileSync(join(out, r.blocks[0].name)), core = (await analyzeSession({ files: [{ name: 'log', bytes: log }] })).view.groups[0].data;
  const places = readFileSync(join(out, r.blocks[0].name.replace('.log', '.index.tsv')), 'latin1').trim().split('\n'), counted = original.replace(/\r+\n/g, '\n').replace(/^\r/gm, '').split(/[\r\n]/);
  assert.equal(core.length, 49);
  for (const x of core) {
    const [, line, byte] = places[x.ref.line].split('\t').map(Number), start = new Date(Number(x.t / 1000000n)).toISOString() + ' $HEHDT,' + x.v.toFixed(2);
    assert.ok(original.startsWith(start, byte) && counted[line - 1].startsWith(start));
  }
  out = fresh();
  const old = put('old.txt', iso, '\r');
  r = importLogs({ output: out, sources: [{ label: 'G', path: old }] });
  assert.deepEqual([r.sources[0].files[0].kept, r.sources[0].files[0].cuts], [40, 39]);
  const rows = readFileSync(join(out, r.blocks[0].name.replace('.log', '.index.tsv')), 'latin1').trim().split('\n').slice(1), lines = readFileSync(join(out, r.blocks[0].name), 'latin1').split('\n');
  for (const [i, x] of rows.entries()) assert.ok(readFileSync(old, 'latin1').startsWith(lines[i].replace(' G: ', ' '), Number(x.split('\t')[2])));     // the byte behind a carriage return

  // One line with a time far ahead does not cost the lines after it. A logger that really pauses keeps all of them.
  const stamps = [0, 1, 2, 3, 4, 5].map(m => iso[0].replace(/^\S+/, x => new Date(Date.parse(x) + m * 1000).toISOString()));
  for (const [i, kept] of [[0, 5], [3, 5], [5, 6]]) {
    r = importLogs({ output: fresh(), sources: [{ label: 'G', path: put('ahead.txt', stamps.map((x, k) => (k === i ? x.replace(/^\d{4}/, '2090') : x))) }] });
    assert.deepEqual([r.sources[0].files[0].kept, r.sources[0].files[0].setAside], [kept, kept === 5 ? { 'Time jumps ahead in this line only': 1 } : {}]);
  }
  r = importLogs({ output: fresh(), sources: [{ label: 'G', path: put('pause.txt', stamps.map((x, k) => (k < 3 ? x : x.replace(/T\d\d/, 'T23')))) }] });
  assert.equal(r.sources[0].files[0].kept, 6);

  // A channel that speaks only every few minutes is not ahead of the others.
  const rare = Array.from({ length: 900 }, (_, k) => [['01', 100], ...(k % 200 ? [] : [['02', 500]])].map(([ch, ms]) => `${new Date(Date.UTC(2026, 0, 1, 3) + k * 1000 + ms).toISOString().slice(0, 23).replaceAll('-', '/').replace('T', ' ')},${ch},${heading(k % 90)}`)).flat();
  assert.deepEqual(importLogs({ output: fresh(), zone: '+00:00', sources: [{ label: 'V', path: put('rare.txt', rare) }] }).sources[0].files[0].setAside, {});

  // Channels of one file that are a little out of order keep all their lines, in the order of time.
  const skewed = Array.from({ length: 300 }, (_, k) => [['01', 100], ['33', 50]].map(([ch, ms]) => `${new Date(Date.UTC(2026, 0, 1, 3) + k * 1000 + ms).toISOString().slice(0, 23).replaceAll('-', '/').replace('T', ' ')},${ch},${heading(k % 90)}`)).flat();
  out = fresh();
  r = importLogs({ output: out, zone: '+00:00', sources: [{ label: 'V', path: put('channels.txt', skewed) }] });
  assert.deepEqual([r.sources[0].files[0].kept, r.sources[0].files[0].setAside], [600, {}]);
  const inOrder = readFileSync(join(out, r.blocks[0].name), 'latin1').trim().split('\n'), places2 = readFileSync(join(out, r.blocks[0].name.replace('.log', '.index.tsv')), 'latin1').trim().split('\n').slice(1);
  assert.deepEqual(inOrder.map(x => x.slice(0, 24)), inOrder.map(x => x.slice(0, 24)).sort());
  for (const [i, x] of inOrder.entries()) assert.equal(skewed[places2[i].split('\t')[1] - 1].split(',').slice(2).join(), x.slice(x.indexOf('$')));

  // The report of a prepared log names what the import left out. An offset of half an hour west is read.
  out = fresh();
  r = importLogs({ output: out, sources: [{ label: 'G', path: put('back.txt', [...stamps.slice(2), ...stamps.slice(0, 2)]) }] });
  const page = execFileSync(process.execPath, [fileURLToPath(new URL('report.mjs', import.meta.url)), '--json', join(out, r.blocks[0].name)], { encoding: 'utf8' });
  assert.match(JSON.parse(page).notes.join(), /2 lines whose time runs backwards/);
  assert.match(render(JSON.parse(page)), /Lines, packets or whole files were left out before this report/);
  r = importLogs({ output: fresh(), zone: '-03:30', sources: [{ label: 'A', path: put('west.raw', ['07/18/2023,00:00:00.1,' + heading(1)]) }] });
  assert.match(r.sources[0].first, /^2023-07-18T03:30:00/);

  // Dates with the day or the month first.
  const dated = (name, rows, dates) => importLogs({ output: fresh(), dates, sources: [{ label: 'A', path: put(name, rows.map(d => d + ',00:00:00.1,' + heading(1))) }], zone: '+00:00' });
  assert.throws(() => dated('may.raw', ['07/08/2023']), /07\/08\/2023, can be read in two ways.*--dates=day/);
  r = dated('may.raw', ['07/08/2023'], 'month');
  assert.deepEqual([r.sources[0].first.slice(0, 10), r.warnings], ['2023-07-08', ['A has no day above 12. Its dates were read with the month first, as entered.']]);
  assert.equal(dated('may.raw', ['07/08/2023'], 'day').sources[0].first.slice(0, 10), '2023-08-07');
  r = dated('day.raw', ['07/08/2023', '18/08/2023']);                                 // a number above 12 shows the order, whatever was entered
  assert.deepEqual([r.sources[0].first.slice(0, 10), r.sources[0].last.slice(0, 10), r.warnings], ['2023-08-07', '2023-08-18', []]);
  assert.equal(dated('day.raw', ['07/08/2023', '18/08/2023'], 'month').sources[0].first.slice(0, 10), '2023-08-07');
  assert.throws(() => dated('both.raw', ['07/08/2023', '18/08/2023', '08/19/2023']), /19 in place of the month/);
  assert.throws(() => dated('may.raw', ['07/08/2023'], 'year'), /Write --dates=day/);

  // Long recordings are divided so that every log fits the core.
  const many = [];
  for (let i = 0; i < 150000; i++) many.push(`${new Date(Date.UTC(2023, 6, 18) + i * 100).toISOString()} ${heading(i % 360)}`);
  out = fresh();
  r = importLogs({ output: out, sources: [{ label: 'C', path: put('many.txt', many) }] });
  assert.deepEqual([r.blockMinutes, r.blocks.map(b => b.lines)], [120, [72000, 72000, 6000]]);

  // Existing files stay as they are.
  assert.throws(() => importLogs({ output: out, sources: [{ label: 'C', path: c }] }), /not empty/);
  assert.throws(() => importLogs({ output: fileURLToPath(new URL('../import-output', import.meta.url)), sources: [{ label: 'C', path: c }] }), /outside the repository/);
  assert.throws(() => importLogs({ output: fresh(), sources: [{ label: 'C', path: put('binary.dat', ['\x00\x01']) }] }), /No supported log line/);
  assert.throws(() => importLogs({ output: fresh(), sources: [{ label: 'COM1', path: c }] }), /Unsupported label/);
  console.log('Log import: five logger formats, time zones, set-aside lines, carriage returns, division and refusals pass.');
} finally {
  rmSync(root, { recursive: true });
}
