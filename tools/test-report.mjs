// Check the one-page report on synthetic recordings. Writes to a temporary folder only.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { capture, msg } from '../core/tests/support.mjs';
import { inspect } from './report.mjs';
import { render } from './report-page.mjs';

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
assert.match(render(data), /nothing could be compared/);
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
console.log('Report: interruptions, largest differences, choice of series, unusable messages, packets, empty recordings and refusals pass.');
