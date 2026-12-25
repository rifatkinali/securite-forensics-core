// Check the one-page report on synthetic recordings. Writes to a temporary folder only.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { capture, msg } from '../core/tests/support.mjs';
import { RULES, inspect } from './report.mjs';
import { STYLE, render } from './report-page.mjs';
import { VERSION } from './shared.mjs';

const START = Date.UTC(2026, 0, 1, 23, 50), stamp = s => new Date(START + s * 1000).toISOString();
const log = rows => [{ name: 'a<b>.txt', bytes: Buffer.from(rows.sort((x, y) => x[0] - y[0]).map(([s, label, body]) => `${stamp(s)} ${label}: ${msg(body)}`).join('\n')) }];
const every = (step, from, to, label, body) => Array.from({ length: Math.ceil((to - from) / step) }, (_, i) => [from + i * step, label, typeof body === 'string' ? body : body(i)]);
const heading = i => `HEHDT,${(100 + i % 50 / 10).toFixed(1)},T`, fix = minute => `GPGGA,120000,40${minute},N,02900.000,E,1,08,1.0,1,M,1,M,,`;
const only = (data, label) => data.series.find(s => s.origin === label);

// One sender starts late, stops for 20 s and ends early. A slow sender is not called silent. All pause together once.
let data = await inspect(log([
  ...every(1, 0, 300, 'A', heading), ...every(1, 400, 700, 'A', heading),
  ...every(1, 30, 100, 'B', i => heading(i).replace('HE', 'IN')), ...every(1, 120, 300, 'B', i => heading(i).replace('HE', 'IN')),
  ...every(1, 400, 600, 'B', i => heading(i).replace('HE', 'IN')), ...every(20, 0, 300, 'SLOW', i => heading(i).replace('HE', 'HC')), ...every(20, 400, 700, 'SLOW', i => heading(i).replace('HE', 'HC'))
]));
assert.deepEqual(data.silences.map(x => [x.id && data.series.find(s => s.id === x.id).origin, x.seconds]), [[null, 101], ['B', 100], ['B', 30], ['B', 21]]);
assert.deepEqual([data.seconds, only(data, 'A').silent.length, only(data, 'SLOW').silent.length], [699, 1, 1]);
assert.equal(data.silences[1].after, null);
assert.equal(data.silences[2].before, null);
let page = render(data);
assert.match(page, /There are 4 interruptions\. The longest is 1 min 41 s: Whole recording, from 2026-01-01 23:54:59\./);
assert.ok(page.includes('a&#60;b&#62;.txt') && !page.includes('a<b>'));

// A GPS that loses its fix again and again still sends every second. Every loss is listed.
data = await inspect(log(every(1, 0, 3600, 'G', i => (i % 48 < 8 ? fix('00.000') : 'GPGGA,120000,,,,,0,00,,,M,,M,,'))));
assert.deepEqual([data.series[0].limitMs, data.silences.length, data.silences[0].seconds, data.series[0].pauses], [10000, 75, 41, null]);
assert.match(render(data), /There are 75 interruptions\. The longest is 41 s: GPS GPGGA.*? Meanwhile 40 messages came without a usable value\./);
// The first message without a value belongs to the interruption that begins with the recording, and the last to the one that ends with it.
data = await inspect(log([...every(1, 0, 60, 'G', i => (i >= 20 && i < 40 ? fix('00.000') : 'GPGGA,120000,,,,,0,00,,,M,,M,,')), ...every(1, 0, 60, 'H', heading)]));
assert.deepEqual(data.silences.map(x => [x.seconds, x.unusable]), [[20, 20], [20, 20]]);
assert.match(render(data), /40 × GGA no fix \(the first one GPGGA, line 1\)/);
// A compass that marks its heading as estimated keeps sending. That is not a silent device.
data = await inspect(log([...every(1, 0, 100, 'C', i => `GPTHS,120.0,${i > 30 && i < 60 ? 'E' : 'A'}`), ...every(1, 0.2, 100, 'C', 'GPHDT,120.0,T')]));
page = render(data);
assert.deepEqual(data.silences.map(x => [x.seconds, x.unusable]), [[30, 29]]);
assert.match(page, /Meanwhile 29 messages came without a usable value/);
assert.match(page, /the device marks the heading as estimated/);
assert.match(page, /Nothing could be compared\..*count as one sender/);
// If it sends nothing meanwhile, a slow sender looks the same. The page says so and gives the number.
data = await inspect(log([...every(1, 0, 3600, 'H', heading), ...every(1, 0, 3600, 'G', fix('00.000')).filter(([t]) => t % 48 < 8)]));
let gappy = only(data, 'G');
assert.deepEqual([gappy.silent.length, gappy.pauses.count, gappy.pauses.longest, data.silences.length], [0, 75, 41, 0]);
page = render(data);
assert.match(page, /No interruption of the positions and headings longer than the limit was found.*GPS GPGGA \(2\) also has 75 shorter pauses of up to 41 s, together 51 min/s);
assert.match(page, /Limit 3 min 25 s: GPS GPGGA \(2\)/);
assert.equal(only(await inspect(log([...every(1, 0, 3600, 'H', heading), ...every(20, 0, 3600, 'G', fix('00.000'))])), 'G').pauses, null);          // a slow sender
// A few messages in a long recording do not set their own limit.
data = await inspect(log([...every(1, 0, 3600, 'H', heading), ...every(1, 100, 106, 'G', fix('00.000')), ...every(1, 1900, 1903, 'G', fix('00.000'))]));
assert.deepEqual(data.silences.map(x => Math.round(x.seconds)), [1795, 1697, 100]);

// The rudder and the engine stop, one without messages and one without a valid status. A sender of single values is named, not judged.
const ship = every(1, 0, 1200, 'H', heading), rudder = every(1, 0.3, 1200, 'R', i => `AGRSA,2.0,${i < 600 ? 'A' : 'V'},,V`), shaft = every(1, 0.5, 300, 'E', 'ERRPM,S,1,80,75,A');
data = await inspect(log([...ship, ...rudder, ...shaft, [100, 'L', 'RCPRC,50,A,,,,,B,1'], [700, 'L', 'RCPRC,10,A,,,,,B,1']]), {});
const named = x => x.quantities.map(id => data.changes.quantities[id - 1].what);
assert.deepEqual(data.silences.map(x => [x.id, named(x), Math.round(x.seconds), x.after]), [[null, ['rpm', 'pitch'], 900, null], [null, ['rudder'], 600, null]]);
page = render(data);
assert.match(page, /No interruption of the positions and headings longer than the limit was found.*There are 2 interruptions of the rudder, steering, engine or thrusters\. The longest is 15 min: Speed of shaft 1, Pitch of shaft 1, from/s);
assert.match(page, /irregularly: Engine lever engine 1\./);
assert.match(page, /2026-01-01 23:50:00 … 2026-01-01 23:59:59|23:50:00 … 23:59:59/);

// Thrusters that are switched off at sea do not hide a lost position.
data = await inspect(log([...every(1, 0, 1200, 'G', i => (i < 500 || i > 560 ? fix('00.000') : 'GPGGA,120000,,,,,0,00,,,M,,M,,')), ...Array.from({ length: 10 }, (_, n) => every(1, 0, 300, 'T', `RCTRC,${n},50,P,,V,,B,R`)).flat()]));
page = render(data);
assert.equal(data.silences.length, 11);
assert.match(page, /There is one interruption, 1 min 2 s: GPS GPGGA \(1\), from/);
assert.match(page, /<td>GPS GPGGA \(1\)<\/td><td>2026-01-01 23:58:19<\/td>.*<td>Order to thruster 0 speed<\/td>.*2 more in the data/s);

// A text log with a carriage return and no line feed. The place counts lines as the core does.
const cut = Buffer.from(log(every(1, 0, 60, 'A', i => `HEHDT,${i < 30 ? 90 : 120}.0,T`))[0].bytes.toString().replace('\n', '\r'));
data = await inspect([{ name: 'cut.txt', bytes: cut }]);
assert.deepEqual([data.returns, data.changes.list[0].to.ref.line], [1, 31]);
assert.match(render(data), /1 carriage returns without a line feed/);

// The largest difference with its lines, the choice of one series per sender, unusable messages and other types.
const place = i => (i === 40 ? fix('00.100') : fix('00.000'));
data = await inspect(log([
  ...every(1, 0.1, 60, 'X', place), ...every(1, 0, 60, 'X', 'GPRMC,120000,A,4000.000,N,02900.000,E,1.0,1.0,010126,,,A'),
  ...every(1, 0.2, 60, 'Y', i => fix('00.000').replace('GP', 'GN')), ...every(10, 0.3, 60, 'Y', 'GNRMC,120000,V,,,,,,,010126,,,N'),
  ...every(1, 0.4, 60, 'Y', 'GNZDA,120000,01,01,2026,00,00')
]));
assert.equal(data.pairs.length, 1);
const [pair] = data.pairs, header = id => data.series.find(s => s.id === id).header;
assert.deepEqual([header(pair.left), header(pair.right), pair.median, Math.round(pair.largest)], ['GPGGA', 'GNGGA', 0, 185]);
assert.equal(pair.at.ns, String(BigInt(START + 40100) * 1000000n));
assert.equal(pair.bins.filter(v => v > 0).length, 1);
assert.deepEqual([data.rejected.map(r => [r.reason, r.count]), data.others], [[['RMC void', 6]], [['GNZDA', 60]]]);

// Several values at the same moment are reported as a possible second device.
data = await inspect(log([...every(1, 0, 60, 'X', fix('00.000')), ...every(1, 0, 60, 'X', fix('00.010')), ...every(1, 0, 60, 'Y', fix('00.000').replace('GP', 'GN'))]));
assert.equal(data.pairs[0].crowded, true);
assert.match(render(data), /may hold more than one device/);

// Packets, a recording without comparable messages, and the command line.
data = await inspect([{ name: 'a.pcap', bytes: capture(...Array.from({ length: 30 }, (_, i) => [100 + (i >> 1), (i % 2) * 1e8, i % 2 ? 1000 : 1001, msg(heading(i))])) }]);
assert.deepEqual([data.series.length, data.series[0].count, data.clock], [2, 15, 'PCAP']);
assert.match(render(data), /packet \d+, packet \d+/);
data = await inspect(log(every(1, 0, 30, 'A', heading)));
assert.match(render(data), /Nothing could be compared/);
data = await inspect(log(every(1, 0, 5, 'Z', 'GPZDA,120000,01,01,2026,00,00')));
assert.match(render(data), /holds no position or heading/);

const root = mkdtempSync(join(tmpdir(), 'securite-report-')), tool = fileURLToPath(new URL('report.mjs', import.meta.url));
try {
  const input = join(root, 'in.txt'), output = join(root, 'out.html');
  writeFileSync(input, log(every(1, 0, 30, 'A', heading))[0].bytes);
  execFileSync(process.execPath, [tool, '--out=' + output, input]);
  assert.match(readFileSync(output, 'utf8'), /^<!DOCTYPE html>[^]*<\/html>\n$/);
  const refused = (...args) => spawnSync(process.execPath, [tool, ...args], { encoding: 'utf8' });
  assert.equal(refused('--out=' + output, input).status, 1);           // never overwrites
  const inside = fileURLToPath(new URL('../report-test.html', import.meta.url));
  assert.match(refused('--out=' + inside, input).stderr, /outside the repository/);
  assert.ok(!existsSync(inside));
  assert.match(refused(input).stderr, /Usage/);
} finally { rmSync(root, { recursive: true, force: true }); }
// Of very many senders only those with the most messages are compared, and the page names the others.
{
  const many = await inspect(log(Array.from({ length: RULES.senders + 2 }, (_, k) => every(1, 0, k < 2 ? 20 : 30, `D${k}`, heading)).flat()));
  assert.deepEqual([many.pairs.length, many.uncompared], [RULES.senders * (RULES.senders - 1) / 2, many.series.filter(s => ['D0', 'D1'].includes(s.origin)).map(s => s.id)]);
  assert.match(render(many), /Not compared: Gyro HEHDT \(1\), Gyro HEHDT \(2\)</);
  assert.deepEqual((await inspect(log(every(1, 0, 30, 'A', heading)))).uncompared, []);
}
// A sender without any usable value is named, and the page does not claim that nothing was interrupted.
{
  const rows = [...every(1, 0, 60, 'GPS1', i => fix('00.000')), ...every(1, 0.1, 60, 'GPS2', i => fix('00.000').replace(',1,08,', ',0,00,')), ...every(1, 0.2, 60, 'AP', 'AGRSA,1.0,V,,V'), ...every(1, 0.3, 60, 'GYRO', heading)];
  const [file] = log(rows), silent = await inspect([{ ...file, bytes: Buffer.from(file.bytes.toString().replace(/(GYRO: [^*]+)\*../g, '$1')) }]), page = render(silent);
  assert.deepEqual(silent.mute.map(s => [s.header, s.origin, s.count, s.reason]), [['GPGGA', 'GPS2', 60, 'GGA no fix'], ['AGRSA', 'AP', 60, 'No valid value'], ['HEHDT', 'GYRO', 60, 'Checksum absent']]);
  assert.match(page, /never a usable value.*GPGGA from GPS2, 60 messages/);
  assert.doesNotMatch(page, /No interruption of the positions/);
  assert.deepEqual((await inspect(log(rows.filter(r => r[1] === 'GPS1')))).mute, []);
}
// A file without times, and senders that always share one time stamp.
assert.match(render(await inspect([{ name: 'x', bytes: Buffer.from('2026-01-01 03:00:00.000 ' + msg('HEHDT,90.0,T')) }])), /No line has a time that can be read/);
assert.match(render(await inspect(log(['A', 'B'].flatMap(l => every(1, 0, 60, l, heading).flatMap(r => [r, [...r]]))))), /Their messages often have the same time/);
// Two gyros and two speeds that disagree are both given for the moment.
{
  const two = [...every(1, 0, 60, 'A', 'HEHDT,90.0,T'), ...every(1, 0.2, 60, 'B', 'HEHDT,130.0,T'), ...every(1, 0.3, 60, 'C', 'HEHDT,91.0,T')], first = await inspect(log(two));
  assert.match(render(await inspect(log(two), { at: BigInt(first.start) + 30000000000n })), /a heading of 90\.0° or 130\.0°, depending on the sender/);
}

// The version in the reports is the one that is cited, and wide tables are not cut off on paper.
assert.match(readFileSync(new URL('../CITATION.cff', import.meta.url), 'utf8'), new RegExp(`^version: ${VERSION.replaceAll('.', '\\.')}$`, 'm'));
assert.ok(readFileSync(new URL('../README.md', import.meta.url), 'utf8').includes(`**Version ${VERSION} ·`));
assert.ok(render(await inspect(log(every(1, 0, 30, 'A', heading)))).includes(`SECURITE Forensics ${VERSION}`));
assert.match(STYLE, /@media print\{.*\.wide\{overflow:visible\}table\{[^}]*min-width:0!important/);
console.log('Report: interruptions, repeated losses, rudder and engine that stop, largest differences, choice of series, unusable messages, packets, empty recordings and refusals pass.');
