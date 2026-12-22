// Run the unmodified core on the rebuilt two-receiver logs. One JSON file per log.
// Usage: node attack.mjs OUTPUT LOG...
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { analyzeSession } from '../core/src/index.mjs';

const [output, ...logs] = process.argv.slice(2);
for (const path of logs) {
  const bytes = readFileSync(path), files = [{ name: basename(path), bytes }];
  const { report, view } = await analyzeSession({ files });
  const id = label => view.groups.find(g => g.meta.origin.object === label)?.meta.id;
  const left = id('M1'), right = id('M2'), out = { counts: report.counts, comparison: null };
  if (left && right) {
    const result = await analyzeSession({ files, selection: { left, right, windowMs: 500 } });
    const { pairs, ...comparison } = result.report.comparison, hash = createHash('sha256');
    const sentence = x => bytes.toString('latin1', ...x.sentence);
    for (const p of pairs) hash.update(`${sentence(p.left)}|${sentence(p.right)}|${p.deltaNs}\n`, 'latin1');
    Object.assign(out, { comparison, pairSha256: hash.digest('hex'), reading: result.assessment.assessment.repeats });
  }
  writeFileSync(join(output, basename(path) + '.json'), JSON.stringify(out));
}
