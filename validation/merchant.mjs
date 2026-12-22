// Compare series of one log with the unmodified core. Usage: node merchant.mjs LOG HEADER:HEADER...
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { analyzeSession } from '../core/src/index.mjs';

const [path, ...wanted] = process.argv.slice(2);
const bytes = readFileSync(path), files = [{ name: basename(path), bytes }];
const { report: { counts, excluded }, view } = await analyzeSession({ files }), out = { counts, excluded, pairs: {} };
const id = header => view.groups.find(g => g.meta.header === header).meta.id;
for (const pair of wanted) {
  const [left, right] = pair.split(':').map(id);
  const result = await analyzeSession({ files, selection: { left, right, windowMs: 500 } });
  const { pairs, ...comparison } = result.report.comparison, hash = createHash('sha256');
  const sentence = x => bytes.toString('latin1', ...x.sentence);
  for (const p of pairs) hash.update(`${sentence(p.left)}|${sentence(p.right)}|${p.deltaNs}\n`, 'latin1');
  out.pairs[pair] = { comparison, pairSha256: hash.digest('hex'), reading: result.assessment.assessment.repeats, repeats: result.assessment.repeats };
}
writeFileSync(path + '.json', JSON.stringify(out));
