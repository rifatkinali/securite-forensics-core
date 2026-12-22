// Run TU1 on event files with several assumed bounds. Usage: node clock.mjs FILE...
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { analyzeTiming } from '../core/src/index.mjs';

for (const path of process.argv.slice(2)) {
  const out = {};
  for (const errorMs of [null, 100, 250, 500]) {
    const { report } = await analyzeTiming({ name: basename(path), bytes: readFileSync(path) },
      { mode: 'anchors', errorMs, basis: 'Assumed bound, no independent source' });
    const { pairs, steps, state, lowMs, highMs, minErrorMs, spanMs } = report.analysis;
    out[errorMs] = { pairs: pairs.length, deltas: pairs.map(p => p.deltaMs), changes: steps.map(s => s.changeMs), state, lowMs, highMs, minErrorMs, spanMs };
  }
  writeFileSync(path + '.json', JSON.stringify(out));
}
