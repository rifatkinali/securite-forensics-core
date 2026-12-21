import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyzeTiming } from '../core/src/index.mjs';

const name = 'observer-fast.txt';
const bytes = readFileSync(new URL('../core/tests/fixtures/' + name, import.meta.url));
const parameters = {
  mode: 'steering', first: 1, last: 18, level: 6, direction: 1,
  maxGapMs: 1000, basis: 'Synthetic'
};
for (const [errorMs, expected] of [[null, null], [1009, 'a-first'], [1010, 'unresolved']]) {
  const { report } = await analyzeTiming({ name, bytes }, { ...parameters, errorMs });
  const { recordedMs, scenarioState } = report.analysis;
  assert.deepEqual(recordedMs, [1010, 3010]);
  assert.equal(scenarioState, expected);
  assert.equal(report.correctionApplied, false);
  assert.equal(report.physicalDelayMs, null);
  console.log('Bound', errorMs ?? 'unknown', '| recorded', recordedMs.join('..'),
              'ms | order', scenarioState ?? 'not assessed');
}
