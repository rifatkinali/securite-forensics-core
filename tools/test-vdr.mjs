// Check the import of voyage data recorder exports on synthetic files. Usage: node tools/test-vdr.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { syntheticEvent } from '../examples/event.mjs';
import { BLOCK_LABELS, LABELS, pack, seal, sealBlocks, syntheticBlocks, syntheticVdr } from '../examples/vdr.mjs';
import { gunzipSync as unpacked } from '../web/shim.mjs';
import { importLogs } from './import.mjs';
import { adviceFor, timeless } from './recorders.mjs';
import { importVdr } from './vdr.mjs';

const root = mkdtempSync(join(tmpdir(), 'securite-vdr-'));
let count = 0;
function prepare(files) {
  const folder = join(root, 'in' + ++count), output = join(root, 'out' + count);
  mkdirSync(folder);
  for (const [name, bytes] of files) { mkdirSync(dirname(join(folder, name)), { recursive: true }); writeFileSync(join(folder, name), bytes); }
  return { folder, output };
}
function run(files, options) {
  const { folder, output } = prepare(files);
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
  assert.equal(good.report.warnings.length, 3);
  has(good, /contacts and analog inputs, which may include the rudder\. They are not read here/);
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
  has(r, /^1 files with messages are in the list of digests and not in the folder: serial\.1\.000000004\./);
  never(good, /not in the folder|are empty/);
  x = syntheticVdr();
  x.set('serial.1.000000007', Buffer.alloc(0));
  has(run(x), /^1 files with messages are empty: serial\.1\.000000007\./);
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

  // Packed blocks give the same log. The numbers of the inputs are those of the settings.
  const packedLog = Buffer.from(syntheticEvent().bytes).toString('latin1').replace(/ (\w+): /g, (_, l) => ` ${BLOCK_LABELS[l]}: `) + '\n', membersOf = bytes => {
    const tar = gunzipSync(bytes), out = new Map();
    for (let at = 0; tar[at]; ) { const size = parseInt(tar.toString('latin1', at + 124, at + 135), 8); out.set(tar.toString('latin1', at, at + 100).replace(/\0+$/, ''), tar.subarray(at + 512, at + 512 + size)); at += 512 + Math.ceil(size / 512) * 512; }
    return out;
  };
  // Every line of the last import leads to its block, line and byte.
  const led = b => {
    const rows = r.report.blocks.flatMap(p => readFileSync(join(r.output, p.name.replace('.log', '.index.tsv')), 'latin1').split('\n').slice(1, -1)), logged = r.log.split('\n'), texts = new Map();
    return rows.length === logged.length - 1 && r.report.files.every((f, i) => f.id === i + 1) && rows.every((row, i) => {
      const [file, line, byte] = row.split('\t').map(Number), f = r.report.files[file - 1];
      if (!texts.has(f.name)) texts.set(f.name, membersOf(b.get(f.name)).get(f.member).toString('latin1'));
      const own = texts.get(f.name), original = own.split('\n')[line - 1];
      return own.startsWith(original, byte) && original.endsWith(logged[i].slice(logged[i].indexOf(': ') + 2));
    });
  };
  for (const ending of ['', '.gz']) {
    const b = syntheticBlocks({ ending });
    r = run(b);
    assert.equal(r.log, packedLog);
    assert.equal(r.report.layout, 'FURUNO, packed blocks');
    assert.deepEqual([r.report.files.length, r.report.files[0].name, r.report.files[0].member, r.report.check.sealed, r.report.closed], [80, 'block.1.5000' + ending, 'serial.5000', true, []]);
    has(r, /^All 80 files .* agree/);
    has(r, /counts inside the file serial\.5000 of block\.1\.5000/);
    has(r, /worked out from published notes only/);
    for (const f of r.report.files) assert.equal(f.sha256, createHash('sha256').update(b.get(f.name)).digest('hex'));
    assert.ok(led(b));
  }
  // The number of a block gets another digit, and the date order is found as before.
  r = run(syntheticBlocks({ first: 9990, dayFirst: false, shift: 36 * day }));
  assert.equal(r.report.dates, 'month first');
  assert.ok(r.log === packedLog.replace(/^\S+/gm, t => new Date(Date.parse(t) + 36 * day).toISOString()));

  // Changed, damaged, empty and foreign blocks are named. The others are still read.
  const swap = (name, edit, ending) => { const b = syntheticBlocks({ ending }), m = membersOf(b.get(name)); b.set(name, edit(m, b.get(name))); return b; };
  x = swap('block.1.5003', m => pack([...m].map(([n, v]) => [n, n === 'serial.5003' ? Buffer.from(v.toString('latin1').replace('HEHDT', 'HEHDM'), 'latin1') : v])));
  has(run(x), /^1 of 80 files .* block\.1\.5003\. They may have been changed/);
  const lost = (edit, reason, list = 80) => {
    x = swap('block.1.5003', edit);
    r = run(x);
    has(r, new RegExp(`^1 blocks gave no messages: block\\.1\\.5003 ${reason}\\. The first of them begins at 2026-01-01T02:00:45\\.000Z`));
    assert.ok(led(x));
    assert.equal(r.report.closed[0].sha256, createHash('sha256').update(x.get('block.1.5003')).digest('hex'));
    assert.deepEqual([r.report.files.length, r.report.closed.length, r.report.closed[0].reason, r.report.check.listed], [79, 1, reason, list]);
    assert.ok(r.log.length < packedLog.length && r.log.length > packedLog.length * 0.95);
  };
  lost((m, bytes) => bytes.subarray(0, bytes.length >> 1), 'cannot be unpacked');
  lost(() => Buffer.from('not packed'), 'cannot be unpacked');
  lost((m, bytes) => { const t = gunzipSync(bytes); t[3] ^= 1; return gzipSync(t); }, 'is damaged');
  lost((m, bytes) => gzipSync(gunzipSync(bytes).subarray(0, 1024)), 'ends too early');
  lost(m => pack([...m].filter(([n]) => !n.startsWith('serial'))), 'holds no messages');
  lost(m => pack([...m].map(([n, v]) => [n, n.startsWith('serial') ? Buffer.alloc(0) : v])), 'holds no messages');
  lost(m => pack([...m].map(([n, v]) => [n.replace('serial.5003', 'serial.5004'), v])), 'holds messages of another block');
  lost(m => pack([...m, ['serial.5003', Buffer.from('x')]]), 'holds messages of another block');
  x = syntheticBlocks();
  for (const n of [3, 4, 5, 6, 7]) x.set('block.1.500' + n, Buffer.from('x'));
  r = run(x);
  has(r, /^5 blocks gave no messages: .*5005 cannot be unpacked and 2 others\./);
  assert.equal(r.report.closed.length, 5);

  // Other ways to write the archive, a large picture beside the messages, and messages that do not fit into memory.
  const rewrite = edit => { const b = syntheticBlocks(); for (const n of b.keys()) if (n.startsWith('block.')) b.set(n, edit(b.get(n), n.split('.')[2])); sealBlocks(b); return b; };
  const heads = (bytes, edit) => { const t = gunzipSync(bytes); for (let at = 0; t[at]; ) { const size = parseInt(t.toString('latin1', at + 124, at + 135), 8); edit(t, at, size); t.write(' '.repeat(8), at + 148); t.write(t.subarray(at, at + 512).reduce((a, b) => a + b, 0).toString(8).padStart(6, '0') + '\0 ', at + 148, 'latin1'); at += 512 + Math.ceil(size / 512) * 512; } return gzipSync(t); };
  for (const [edit, options] of [
    [z => gzipSync(gunzipSync(z).subarray(0, -1024))], [z => heads(z, (t, at) => { t[at + 156] = 0; })],
    [z => heads(z, (t, at, size) => t.write(size.toString(8).padStart(11, ' ') + ' ', at + 124))], [(z, n) => heads(z, (t, at) => { const name = './' + t.toString('latin1', at, at + 40).replace(/\0.*$/s, ''); t.write(name, at); })],
    [(z, n) => pack([['screen.' + n, Buffer.alloc(n < 5002 ? 3e6 : 10)], ...membersOf(z)])], [z => z, { hold: 0 }]
  ]) assert.equal(run(rewrite(edit), options).log, packedLog);

  // Two tracks can use the same numbers. A name that changes in the settings of one block is not used. Inputs above 9 keep the number of the settings.
  x = syntheticBlocks();
  const later = Math.max(...Buffer.from(x.get('Track.txt')).toString().match(/\d+(?=\n)/g)) + 15;
  x.set('block.2.5000', pack([['serial.5000', Buffer.from(membersOf(x.get('block.1.5079')).get('serial.5079').toString('latin1').replace(/02:19:(\d\d)/g, (_, s) => `02:20:${String(s - 45).padStart(2, '0')}`), 'latin1')]]));
  x.set('Track.txt', Buffer.concat([x.get('Track.txt'), Buffer.from(`5000,2,${later}\n`)]));
  r = run(x);
  assert.deepEqual([r.report.files.length, r.report.files.at(-1).name, r.report.files.at(-1).kept > 0], [81, 'block.2.5000', true]);
  const settings = edit => rewrite((z, n) => pack([...membersOf(z)].map(([name, v]) => [name, edit(name, v.toString('latin1'), n)]).map(([name, v]) => [name, Buffer.from(v, 'latin1')])));
  assert.ok(run(settings((name, v) => (name === 'configure.5009' ? v.replace('GPS 1', 'Log') : v))).report.sources.some(s => s.label === 'Port.c9-1'));
  assert.ok(run(settings((name, v) => (name.startsWith('serial') ? v.replaceAll('<c9,100002', '<c9,100010') : v.replace(/(<category id="Serial">.*?)<channel id="2"/s, '$1<channel id="16"')))).report.sources.some(s => s.label === 'GPS_2.c9-16'));

  // Time the importer separately from the cost of creating 6,000 files.
  x = new Map([['Track.txt', Buffer.from(Array.from({ length: 6000 }, (_, i) => `${i + 1},1,${1767225600 + i * 15}\n`).join(''))]]);
  for (let i = 1; i <= 6000; i++) x.set('serial.1.' + String(i).padStart(9, '0'), Buffer.alloc(0));
  const many = prepare(x), began = performance.now();
  assert.throws(() => importVdr(many), /unknown layout/);
  assert.ok(performance.now() - began < 5000);

  x = syntheticBlocks();
  for (const n of x.keys()) if (n.startsWith('block.')) x.set(n, Buffer.from('x'));
  assert.throws(() => run(x), /None of the 80 blocks could be read\. The first one, block\.1\.5000, cannot be unpacked/);
  x = syntheticBlocks(); x.delete('block.1.5010'); x.set('block.2.7', x.get('block.1.5011'));
  r = run(x);
  has(r, /^1 blocks named/); has(r, /^1 files with messages have no time/);
  x = syntheticBlocks(); x.set('viewerConfig.dat', Buffer.from('other'));
  has(run(x), /differs from the check file/);
  x = syntheticBlocks(); x.delete('viewerConfig.dat');
  has(run(x), /list of digests itself could not be checked/);
  x = syntheticBlocks(); x.set('block.1.5000.gz', x.get('block.1.5000'));
  assert.throws(() => run(x), /two files for one block/);
  assert.throws(() => run(new Map([...syntheticVdr(), ...syntheticBlocks()])), /two exports/);

  // The page unpacks with its own program. Every form of packing gives what Node.js gives, and damage is noticed.
  const noise = Buffer.from(Array.from({ length: 70000 }, (_, i) => Math.imul(i ^ i >>> 7, 2654435761) >>> 24)), samples = [Buffer.alloc(0), Buffer.from('a'), Buffer.alloc(100000, 7), noise, Buffer.concat([noise, Buffer.from(plain), noise])];
  for (const s of samples) for (const level of [0, 1, 9]) for (const strategy of [0, 2, 4]) {
    const z = gzipSync(s, { level, strategy });
    assert.ok(s.equals(Buffer.from(unpacked(z))));
    assert.ok(Buffer.concat([s, s]).equals(Buffer.from(unpacked(Buffer.concat([z, z])))));
    for (const at of [12, z.length >> 1, z.length - 6]) { const d = Buffer.from(z); d[at] ^= 16; const both = [gunzipSync, unpacked].map(f => { try { return Buffer.from(f(d)).toString('latin1'); } catch { return null; } }); assert.equal(both[0], both[1]); }
    assert.throws(() => unpacked(z.subarray(0, -1)));
  }
  assert.throws(() => unpacked(gzipSync(Buffer.alloc(5000)), { maxOutputLength: 4999 }), /too large/);
  // The optional fields of the header, reserved flags, bytes behind the archive and a wrong length.
  const body = gzipSync(Buffer.from(plain)), both = z => [gunzipSync, unpacked].map(f => { try { return createHash('md5').update(f(z)).digest('hex'); } catch { return null; } });
  const crc = z => { let c = -1; for (const b of z) { c ^= b; for (let i = 0; i < 8; i++) c = c >>> 1 ^ (c & 1 ? 0xedb88320 : 0); } return Buffer.from([~c & 255, ~c >>> 8 & 255]); };
  const fields = [[2, ''], [4, '\x03\0abc'], [8, 'name\0'], [16, 'note\0'], [30, '\x03\0abcname\0note\0'], [32, ''], [64, ''], [128, '']];
  for (const [flags, extra] of fields) {
    const head = Buffer.concat([body.subarray(0, 10), Buffer.from(extra, 'latin1')]);
    head[3] = flags;
    const [a, b] = both(Buffer.concat([head, flags & 2 ? crc(head) : Buffer.alloc(0), body.subarray(10)]));
    assert.equal(a, b);
    assert.equal(a === null, flags > 31);
    if (flags & 2) assert.deepEqual(both(Buffer.concat([head, Buffer.from('ab'), body.subarray(10)])), [null, null]);
  }
  for (const tail of ['\0', '\0\0\xff', '\xff', '\x1f', '\x1f\x8b', 'text']) { const [a, b] = both(Buffer.concat([body, Buffer.from(tail, 'latin1')])); assert.equal(a, b); assert.equal(a === null, tail[0] !== '\0'); }
  const short = Buffer.from(body); short[short.length - 4] ^= 1;
  assert.throws(() => unpacked(short), /length/);

  // Recorders that cannot be read are named by their files, with the export to ask for. Other names give no advice.
  const other = [['log/202601010000/L_000012.log', /JCY-1900.*file with DD|JCY-1900.*with DD in its name/], ['Log/202601010000/L0000012.log', /JCY-1800/], ['12345670101.VEE', /Danelec.*Do not choose “Export raw data”/], ['260101,000000,DD,1234567.txt', /common file names.*do not publish/],
    ['vdrdata/260101-0000/260101,000000,1234567.zip', /Consilium.*do not publish/], ['X-VDR.xml', /AMI/], ['Archive/20260101/0000/a.zip', /AMI/], ['MainNMEA/a.vdr', /Rutter/], ['2026010100/20260101000000.DAT', /Highlander/], ['block.1.5000', /Track\.txt is missing/], ['serial.1.000000001', /Track\.txt is missing/]];
  for (const [name, pattern] of other) {
    const advice = adviceFor(['readme.txt', name.replaceAll('/', '\\')]);
    assert.match(advice, pattern);
    assert.ok(advice.includes(name) && advice.endsWith('Keep the original files as they are.'));
    assert.throws(() => run(new Map([[name, Buffer.from('x')]])), e => pattern.test(e.message) && /two FURUNO layouts|holds no period/.test(e.message));
    assert.throws(() => importLogs({ output: join(root, 'none'), sources: [{ label: 'A', path: join(root, 'in' + count) }] }), pattern);
  }
  for (const name of ['gyro.log', 'L01.log', 'L_240211.log', '2026-01-01.txt', 'serial.txt', 'MainNMEA.txt', 'block.txt', '20260101000000.dat']) assert.equal(adviceFor([name]), null);
  // The folder itself can show the recorder, and a file can be named instead of a folder.
  mkdirSync(join(root, '2026010100'));
  writeFileSync(join(root, '2026010100', '20260101000000.dat'), 'x');
  assert.throws(() => importVdr({ output: join(root, 'none'), folder: join(root, '2026010100') }), /Highlander/);
  writeFileSync(join(root, '1.vee'), 'x');
  assert.throws(() => importVdr({ output: join(root, 'none'), folder: join(root, '1.vee') }), /holds no period of a known layout\. In the Danelec/);
  // A complete export at another place or for the other import is not called incomplete.
  const whole = join(root, 'whole');
  mkdirSync(join(whole, 'usb'), { recursive: true });
  for (const [name, bytes] of syntheticBlocks()) writeFileSync(join(whole, 'usb', name), bytes);
  for (const wrong of [() => importVdr({ output: join(root, 'none'), folder: whole }), ...[whole, join(whole, 'usb')].map(path => () => importLogs({ output: join(root, 'none'), sources: [{ label: 'A', path }] }))])
    assert.throws(wrong, e => /looks like a FURUNO export.*tools\/vdr\.mjs.*usb\/Track\.txt/.test(e.message) && !/missing|Remove/.test(e.message));
  assert.match(adviceFor(['a/track.txt', 'a/serial.1.000000001']), /is a\/track\.txt\. The tools look for the name Track\.txt/);
  // Messages without a time in front of them. A time at another place is not denied.
  const bare = '$HEHDT,1.0,T*00\r\n$HEHDT,1.1,T*00\r\n';
  assert.match(timeless(Buffer.from(bare)), /No other time was found.*Export raw data/);
  for (const text of ['!AIVDM,1,1,,A,15MwkT1P37G?fl0E,0*4E,r1,1767225600\n'.repeat(3), '$HEHDT,1.0,T*00,2026-01-01T00:00:00Z\n'.repeat(3), '$HEHDT,1.0,T,1767225600\n'.repeat(3), ('TIME: 2026-01-01 00:00:00\n' + bare).repeat(3), ('20260101000000\n' + bare).repeat(3)])
    assert.match(timeless(Buffer.from(text)), /times in another place/);
  for (const text of ['2026-01-01T00:00:00Z $HEHDT,1.0,T\n'.repeat(3), '2026-01-01T00:00:00Z $HEHDT,1.0,T\n'.repeat(3) + bare, 'text\n']) assert.equal(timeless(Buffer.from(text)), null);
  assert.throws(() => run(new Map([['a.txt', Buffer.from(bare)]])), /not a supported export/);
  assert.throws(() => importLogs({ output: join(root, 'none'), sources: [{ label: 'A', path: join(root, 'in' + count) }] }), /No supported log line in a\.txt\. Its lines begin with the message/);
  console.log('Recorder import: packed blocks, advice, names, places, date order, digests, missing blocks, set-aside lines, carriage returns and refusals pass.');
} finally { rmSync(root, { recursive: true, force: true }); }
