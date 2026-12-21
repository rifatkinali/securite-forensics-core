import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyzeSession } from '../core/src/index.mjs';

const name = 'case-003.pcap';
const bytes = readFileSync(new URL('../core/tests/fixtures/' + name, import.meta.url));
const result = await analyzeSession({
  files: [{ name, bytes }], fixture: true, pool: true,
  selection: { left: 1, right: 4, windowMs: 500 }
});
const { pairs, unit } = result.report.comparison;
assert.equal(pairs.length, 51);
assert.equal(unit, 'm');
assert.ok(pairs.every(p => p.deltaNs === '55000000'));
console.log(pairs.length + ' pairs | arrival separation 55 ms');
for (const p of [pairs[23], pairs[24]]) {
  console.log('Packets', p.left.packet, 'and', p.right.packet, '|', p.distance.toFixed(1), unit);
}
