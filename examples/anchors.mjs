import assert from 'node:assert/strict';
import { analyzeTiming } from '../core/src/index.mjs';

// Both clocks record events p and q in the same order and segment.
const bytes = new TextEncoder().encode([
  'event_id,clock,ms,segment',
  'p,A,0,s', 'q,A,2000,s', 'p,B,99,s', 'q,B,2101,s', ''
].join('\n'));

for (const [errorMs, expected] of [[null, 'unknown'], [0, 'inconsistent'], [1, 'compatible']]) {
  const { report } = await analyzeTiming({ name: 'events.csv', bytes }, {
    mode: 'anchors', errorMs, basis: 'Synthetic'
  });
  const { state, lowMs, highMs } = report.analysis;
  assert.equal(state, expected);
  if (state === 'compatible') assert.deepEqual([lowMs, highMs], [100, 100]);
  console.log('Bound', errorMs ?? 'unknown', '|', state,
              lowMs === null ? '' : '| offset ' + lowMs + '..' + highMs + ' ms');
}
