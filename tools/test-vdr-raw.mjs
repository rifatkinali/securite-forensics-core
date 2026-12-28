// Check the import of JRC and Danelec files on synthetic files. Usage: node tools/test-vdr-raw.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { jrcBox, jrcStamped, jrcSteps, rawLog, syntheticClocked, syntheticJrc, syntheticVee, syntheticVdr, veeInput, veePeriod, veeSum } from '../examples/vdr.mjs';
import { importVdr } from './vdr.mjs';

const root = mkdtempSync(join(tmpdir(), 'securite-raw-')), T = Date.UTC(2026, 0, 1, 2), HOUR = 3600000;
let count = 0;
function run(files, { inside = '', ...options } = {}) {
  const folder = join(root, 'in' + ++count), output = join(root, 'out' + count);
  mkdirSync(folder);
  for (const [name, bytes] of files) { mkdirSync(dirname(join(folder, name)), { recursive: true }); writeFileSync(join(folder, name), bytes); }
  const report = importVdr({ output, folder: join(folder, inside), ...options });
  const aside = readFileSync(join(output, 'set-aside.tsv'), 'latin1').split('\n').slice(1, -1).map(x => x.split('\t'));
  return { report, output, aside, log: report.blocks.map(b => readFileSync(join(output, b.name), 'latin1')).join('') };
}
const has = (r, pattern) => assert.ok(r.report.warnings.some(w => pattern.test(w)), `${pattern} in\n${r.report.warnings.join('\n')}`);
const never = (r, pattern) => assert.ok(!r.report.warnings.some(w => pattern.test(w)), String(pattern));
const hdt = (v, lead = 'HE') => { const s = `${lead}HDT,${v.toFixed(1)},T`; return `$${s}*${[...s].reduce((a, c) => a ^ c.charCodeAt(0), 0).toString(16).toUpperCase().padStart(2, '0')}`; };
// Every line of the log leads to its file, line and byte. `cut` messages stand in several records, so only their first letters are compared.
function led(r, files, { text = false, letters = 0 } = {}) {
  const rows = r.report.blocks.flatMap(b => readFileSync(join(r.output, b.name.replace('.log', '.index.tsv')), 'latin1').split('\n').slice(1, -1)), logged = r.log.split('\n').slice(0, -1);
  assert.equal(rows.length, logged.length);
  const find = name => [...files].find(([path]) => path === name || path.endsWith('/' + name))[1], cache = new Map();
  rows.forEach((row, i) => {
    const [file, line, byte] = row.split('\t').map(Number), { name } = r.report.files[file - 1], message = logged[i].slice(logged[i].indexOf(': ') + 2);
    if (!cache.has(name)) cache.set(name, Buffer.from(find(name)).toString('latin1'));
    assert.ok(cache.get(name).startsWith(letters ? message.slice(0, letters) : message, byte), logged[i]);
    if (text && i % 50 === 0) assert.equal(cache.get(name).slice(0, byte).split('\n').length, line);
  });
}
const change = (files, name, edit) => files.set(name, edit(Buffer.from(files.get(name))));

try {
  // The same event in every layout gives the same log. Sound is not read.
  for (const [files, layout, expected, options] of [
    [syntheticJrc(), /JCY-1800/, rawLog(), {}], [syntheticJrc({ stamped: true }), /JCY-1900/, rawLog(), {}],
    [syntheticClocked(), /DM100/, rawLog({ label: l => 'CH' + String({ GPS1: 3, GPS2: 4, GYRO1: 5, GYRO2: 770, ECDIS: 12 }[l]).padStart(2, '0') }), { text: true }],
    [syntheticClocked({ seconds: true }), /DM100/, rawLog({ step: 1000, label: l => 'COM' + String({ GPS1: 3, GPS2: 4, GYRO1: 5, GYRO2: 770, ECDIS: 12 }[l]).padStart(2, '0') }), { text: true }],
    [new Map([['a/x.vee', syntheticVee()]]), /\.vee/, rawLog({ step: 100, label: veeInput(false) }), { letters: 9 }],
    [new Map([['a/x.VEE', syntheticVee({ directory: true })]]), /\.vee/, rawLog({ step: 100, label: veeInput(true) }), { letters: 9 }],
    [new Map([['x.vee', syntheticVee({ directory: true, cut: false })]]), /\.vee/, rawLog({ step: 100, label: veeInput(true) }), {}]
  ]) {
    const r = run(files);
    assert.match(r.report.layout, layout);
    assert.ok(r.log === expected, `${layout}: the log differs`);
    assert.deepEqual([r.aside, r.report.closed, r.report.check], [[], [], null]);
    has(r, /worked out from published notes only.*No real export was available/);
    never(r, /set aside|could not be read/);
    for (const f of r.report.files) assert.equal(f.sha256, createHash('sha256').update([...files].find(([path]) => path === f.name || path.endsWith('/' + f.name))[1]).digest('hex'));
    led(r, files, options);
  }
  has(run(syntheticClocked({ seconds: true })), /whole seconds only/);
  never(run(syntheticClocked()), /whole seconds only/);
  has(run(new Map([['x.vee', syntheticVee({ directory: true })]])), /checksums of 80 periods agree/);
  has(run(new Map([['x.vee', syntheticVee()]])), /No digests or checksums.*/);

  // Across midnight and a new year, and from the folder of the logs or of one hour only.
  const shift = 22 * HOUR - 24 * HOUR - 600000;
  for (const stamped of [false, true]) assert.ok(run(syntheticJrc({ stamped, shift })).log === rawLog({ shift }));
  assert.ok(run(syntheticJrc(), { inside: 'Log' }).log === rawLog());
  assert.ok(run(syntheticJrc(), { inside: 'Log/202601010200' }).log === rawLog());
  const single = join(root, 'single.vee');
  writeFileSync(single, syntheticVee());
  assert.equal(importVdr({ output: join(root, 'one'), folder: single }).files[0].name, 'single.vee');
  assert.throws(() => run(syntheticJrc(), { types: ['ZDA'] }), /No sentence of the requested types/);

  // JCY-1800: the hour comes from the folder, the minute from the name, the second and steps of 5 ms from the record.
  let r = run(new Map([['202601010200/L0190000.log', jrcSteps(7, 199, 4, hdt(1))]]));
  assert.equal(r.log, `2026-01-01T02:19:07.995Z Port.4: ${hdt(1)}\n`);
  // Names that leave the time open are not guessed.
  const good = ['202601010200/L0190000.log', jrcSteps(7, 0, 4, hdt(1))];
  r = run(new Map([good, ['202601010200/L0201530.log', jrcSteps(1, 0, 4, hdt(2))], ['202601010221/L0220000.log', jrcSteps(1, 0, 4, hdt(2))], ['202613010200/L0230000.log', jrcSteps(1, 0, 4, hdt(2))], ['202601010200/L0240000.log', Buffer.alloc(0)]]));
  assert.deepEqual([r.report.closed.length, r.report.files.length, r.log.split('\n').length], [4, 1, 2]);
  has(r, /^4 files could not be read.*minute open.* and 1 others/);
  // A damaged record, a cut end and foreign bytes cost only themselves.
  const damaged = Buffer.concat([jrcSteps(1, 0, 4, hdt(1)), Buffer.from('rubbish'), jrcSteps(2, 0, 4, hdt(2)), jrcSteps(3, 0, 4, hdt(3)).subarray(0, 12), jrcSteps(4, 0, 4, hdt(4)), jrcSteps(75, 0, 4, hdt(5)), jrcSteps(6, 0, 4, hdt(6)).subarray(0, -1)]);
  r = run(new Map([['202601010200/L0190000.log', damaged]]));
  assert.deepEqual(r.log.match(/HDT,\d/g), ['HDT,1', 'HDT,2', 'HDT,4']);
  assert.deepEqual(r.aside.map(x => x[3]), Array(4).fill('Damaged record'));
  assert.equal(r.aside.map(x => x[2])[0], String(jrcSteps(1, 0, 4, hdt(1)).length));
  // Text before a message, two messages in one and control characters are set aside.
  r = run(new Map([['202601010200/L0190000.log', Buffer.concat([hdt(1), 'x' + hdt(2), '$HEHD' + hdt(3), '\\s:GP1*00\\' + hdt(4), hdt(5).replace('T*', '\x07*')].map((s, i) => jrcSteps(i, 0, 4, s)))]]));
  assert.deepEqual(r.log.match(/HDT,\d/g), ['HDT,1', 'HDT,4']);
  assert.deepEqual(r.aside.map(x => x[3]), ['Text before the message', 'Text before the message', 'Control character in the message']);
  // A clock that goes back. The largest step is given.
  r = run(new Map([['202601010200/L0190000.log', Buffer.concat([1, 2, 9, 3, 10].map(s => jrcSteps(s, 0, 4, hdt(s))))]]));
  has(r, /^1 lines were set aside: Time runs backwards, by up to 6\.000 s/);
  // Lines that are a little out of order between two inputs and two files are sorted.
  r = run(new Map([['202601010200/L0190000.log', Buffer.concat([jrcSteps(59, 199, 4, hdt(1)), jrcSteps(59, 190, 5, hdt(2))])], ['202601010200/L0200000.log', jrcSteps(0, 0, 4, hdt(3))]]));
  assert.deepEqual(r.log.match(/HDT,\d/g), ['HDT,2', 'HDT,1', 'HDT,3']);

  // JCY-1900: damage, a cut file, an invalid and a far time, a file of another kind.
  const times = [0, 1000, 2000, 3000, 4000], records = times.map((t, i) => jrcStamped(T + t, 9, hdt(i + 1)));
  r = run(new Map([['202601010200/L_000000.log', jrcBox(T, records).subarray(0, -30)]]));
  assert.deepEqual([r.log.match(/HDT,\d/g).length, r.aside.map(x => x[3])], [4, ['Damaged record']]);
  has(r, /^1 files are shorter or longer than they say/);
  const wrong = Buffer.from(records[2]), far = jrcStamped(T + 40 * 24 * HOUR, 9, hdt(9));
  wrong[4] = 9;
  r = run(new Map([['202601010200/L_000000.log', jrcBox(T, [records[0], wrong, records[3], far, records[4], Buffer.from(records[4].toString('latin1').replace('20260101', '20261301'), 'latin1')])], ['202601010200/L_000100.log', Buffer.from('VoyageDtRec 2026')]]));
  assert.deepEqual(r.log.match(/HDT,\d/g), ['HDT,1', 'HDT,4', 'HDT,5']);
  assert.deepEqual(r.aside.map(x => x[3]).sort(), ['Damaged record', 'Invalid time', 'Time far from its file']);
  has(r, /^1 files could not be read.*L_000100\.log does not begin like a log/);

  // Files with the time before the messages. A damaged time is not replaced by the one before it.
  const name = '20260101/02/DD/260101,020000,DD,1.dat', say = rows => new Map([[name, Buffer.from(rows.join('\r\n') + '\r\n', 'latin1')]]);
  r = run(say(['Time : 2026-01-01 02:00:00.100', 'CH03:' + hdt(1), 'Time : 2026-01-01 02:6x', 'CH03:' + hdt(2), 'Recv Data!\n\x01\x02', 'Time : 2026-02-30 02:00:00.100', 'CH03:' + hdt(3), 'Time : 2026-01-01 02:00:02.100', 'CH03:' + hdt(4), 'other']));
  assert.deepEqual(r.log.match(/HDT,\d/g), ['HDT,1', 'HDT,4']);
  assert.deepEqual(r.aside.map(x => x[3]).sort(), ['Invalid time', 'Invalid time', 'No time before the message', 'No time before the message', 'Unknown line']);
  // The number of the file is a number: 9 comes before 10. The angle that a maker writes in binary is not read and is counted.
  const at = s => `Time : 2026-01-01 02:00:${s}.000`;
  r = run(new Map([['260101,020000,DD,10.dat', Buffer.from(`${at('05')}\r\nCH03:${hdt(2)}\r\n`)], ['260101,020000,DD,9.dat', Buffer.from(`${at('01')}\r\nCH03:${hdt(1)}\r\nCH18:$LDXA+00.4,\x01\x02*\x03\x04\r\n`)]]));
  assert.deepEqual([r.log.match(/HDT,\d/g), r.aside, r.report.files[0].otherSentences], [['HDT,1', 'HDT,2'], [], { '(no sentence)': 1 }]);
  // The same names with other lines belong to the import of logger files.
  assert.throws(() => run(new Map([[name, Buffer.from(`2026/01/01 00:00:00.100,33,${hdt(1)}\r\n`)]])), /each maker writes their lines differently/);

  // .vee: a damaged period is named with its time, and the others are read. Two halves around it are not joined.
  const made = (list, options = {}) => new Map([['x.vee', Buffer.concat([Buffer.alloc(512), ...list, Buffer.alloc(3000)])]]), headings = x => x.log.match(/HDT,\d+/g);
  for (const directory of [false, true]) {
    const p = (k, records, more = {}) => veePeriod(T + k * 15000, records, { directory, ...more }), line = v => hdt(v) + '\r\n';
    const three = [p(0, [[5, 3, line(1)], [5, 149, '$HEHD']]), p(1, [[5, 0, 'T,2.0,T\r\n'], [5, 5, line(3)], [5, 149, '$HEHD']]), p(2, [[5, 0, 'T,4.0,T\r\n'], [5, 7, line(5)]])];
    r = run(made(three));
    assert.deepEqual(headings(r), ['HDT,1', 'HDT,2', 'HDT,3', 'HDT,4', 'HDT,5']);
    assert.match(r.log, /02:00:15\.000Z Port\.5: \$HEHDT,2\.0,T\n/);
    const broken = Buffer.from(three[1]), mark = broken.indexOf(Buffer.from([0x05, 0x15]));   // the second record says another length
    broken[mark + 1] = directory ? 0x16 : 3;
    r = run(made([three[0], broken, three[2]]));
    assert.deepEqual(headings(r), ['HDT,1', 'HDT,5']);
    assert.deepEqual([r.report.closed.length, r.report.closed[0].start, r.aside.map(x => x[3])], [1, '2026-01-01T02:00:15.000Z', ['Message without an end']]);
    has(r, /^1 periods could not be read, or only in part: x\.vee has a section of messages that is damaged at 2026-01-01T02:00:15/);
    // A period is missing, one has a damaged time, one goes back.
    r = run(made([three[0], three[2]]));
    assert.deepEqual(headings(r), ['HDT,1', 'HDT,5']);
    const first = p(0, [[5, 3, line(1)]]);
    r = run(made([first, p(9000, [[5, 1, line(8)]]), p(1, [[5, 1, line(3)]])]));
    assert.deepEqual(headings(r), ['HDT,1', 'HDT,3']);
    has(r, /far from its neighbours/);
    r = run(made([p(1, [[5, 1, line(1)]]), p(0, [[5, 1, line(2)]]), p(2, [[5, 1, line(3)]])]));
    assert.deepEqual(headings(r), ['HDT,1', 'HDT,3']);
    has(r, /Time runs backwards/);
    // The newest part stands first.
    r = run(made([p(3, [[5, 1, line(4)]]), p(4, [[5, 1, line(5)]]), p(0, [[5, 1, line(1)]]), p(1, [[5, 1, line(2)]])]));
    assert.deepEqual(headings(r), ['HDT,1', 'HDT,2', 'HDT,4', 'HDT,5']);
    has(r, /begins with a later part/);
    // The last period alone has an earlier time, so it is not put first. The file ends with its last period.
    r = run(new Map([['x.vee', Buffer.concat([p(3, [[5, 1, line(4)]]), p(4, [[5, 1, line(5)]]), p(0, [[5, 1, line(1)]])])]]));
    assert.deepEqual([headings(r), r.report.closed, r.aside.map(a => a[3])], [['HDT,4', 'HDT,5'], [], ['Time runs backwards']]);
    never(r, /later part/);
    // An input that is one step behind another. The file ends inside a period.
    r = run(made([p(0, [[5, 4, line(1)], [6, 3, line(2)]])]));
    assert.deepEqual(headings(r), ['HDT,2', 'HDT,1']);
    r = run(new Map([['x.vee', Buffer.concat([three[0], three[1].subarray(0, directory ? 900 : 1360)])]]));
    assert.deepEqual([headings(r), r.report.closed.length], [['HDT,1'], 1]);
  }
  // The sections are checked: a damaged directory, a damaged network section beside good messages, and a mark inside a picture.
  const net = [[200, 5, hdt(7) + '\r\n']], one = () => veePeriod(T, [[5, 3, hdt(1) + '\r\n']], { directory: true, net });
  let x = one(); x[90] ^= 1;
  r = run(made([x, veePeriod(T + 15000, [[5, 3, hdt(2) + '\r\n']], { directory: true })]));
  assert.deepEqual([headings(r), r.report.closed[0].reason], [['HDT,2'], 'has a damaged directory']);
  x = one(); x[x.indexOf('HDT,7')] ^= 1;
  r = run(made([x]));
  assert.deepEqual([headings(r), r.report.closed[0].reason], [['HDT,1'], 'has a section of messages that is damaged']);
  const inner = Buffer.concat([one(), Buffer.alloc(0)]);
  inner.set(inner.subarray(0, 8), 512 + 476); veeSum(inner.subarray(512, 512 + 476 + 8 + 8));
  assert.deepEqual(headings(run(made([inner]))), ['HDT,1', 'HDT,7']);
  // A mark that stands across two pieces of the file is found.
  for (const at of [8388608 - 5, 8388608 - 1, 8388608, 8388608 - 1040, 8388608 - 1350]) assert.deepEqual(headings(run(new Map([['x.vee', Buffer.concat([Buffer.alloc(at), veePeriod(T, [[5, 3, hdt(1) + '\r\n']])])]]))), ['HDT,1']);
  assert.throws(() => run(new Map([['x.vee', Buffer.from('x')]])), /holds no period of a known layout.*VDR Explorer.*Do not choose “Export raw data”/);
  assert.throws(() => run(new Map([['x.vee', Buffer.alloc(0)]])), /x\.vee, is empty/);

  // Two recordings, two kinds and two files at once are refused. FURUNO is read as before.
  const under = (files, folder) => [...files].map(([n, b]) => [`${folder}/${n}`, b]);
  assert.throws(() => run(new Map([...under(syntheticJrc(), 'a'), ...under(syntheticJrc({ shift: HOUR }), 'b')])), /more than one recording: in\d+\/a\/Log and in\d+\/b\/Log/);
  assert.throws(() => run(new Map([...syntheticJrc(), ['x.vee', syntheticVee()]])), /two kinds of recordings/);
  assert.throws(() => run(new Map([['a.vee', Buffer.alloc(9)], ['b.vee', Buffer.alloc(9)]])), /2 files of the type \.vee/);
  assert.throws(() => run(new Map([...under(syntheticClocked(), 'a'), ...under(syntheticClocked(), 'b')])), /more than one recording/);
  assert.match(run(new Map([...syntheticVdr(), ['x.vee', Buffer.alloc(9)]])).report.layout, /FURUNO/);

  // Random damage never stops the run without a message, and no line gets a message that is not in the file.
  let seed = 7;
  const random = n => (seed = seed * 48271 % 2147483647) % n, sources = [['202601010200/L0000000.log', [...syntheticJrc()][0][1]], ['202601010200/L_000000.log', [...syntheticJrc({ stamped: true })][0][1]], ['260101,020000,DD,1.dat', [...syntheticClocked()][0][1].subarray(0, 20000)], ['x.vee', syntheticVee({ cut: false }).subarray(0, 60000)], ['y.vee', syntheticVee({ cut: false, directory: true }).subarray(0, 100000)]];
  let read = 0, refused = 0;
  for (let i = 0; i < 150; i++) {
    const [path, bytes] = sources[i % sources.length], b = Buffer.from(bytes.subarray(0, i % 3 ? bytes.length : random(bytes.length)));
    for (let k = random(12); k >= 0 && b.length; k--) b[random(b.length)] = random(256);
    try { r = run(new Map([[path, b]])); led(r, new Map([[path, b]])); read++; } catch (error) { assert.match(error.message, /No message could be read|not a supported export|No sentence|holds no period|looks like/); refused++; }
  }
  assert.ok(read > 100, `${read} read, ${refused} refused`);
  console.log('Recorder import, JRC and Danelec: five layouts, names, places, clocks, cut messages, damaged records and periods, order and refusals pass.');
} finally { rmSync(root, { recursive: true, force: true }); }
