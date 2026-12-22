// Run the unmodified core on converted logs and record what it exports.
// Usage: node core.mjs WORK LOG...
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { analyzeSession, compareReport } from '../core/src/index.mjs';

const [work, ...logs] = process.argv.slice(2);
const { pairs } = JSON.parse(readFileSync(new URL('sources.json', import.meta.url)));

async function run(path) {
  const pair = pairs.find(p => p.id === basename(dirname(path)));
  const bytes = readFileSync(path), files = [{ name: basename(path), bytes }];
  const inventory = await analyzeSession({ files });
  const { counts, excluded, segments } = inventory.report;
  const out = { counts, segments, excluded: excluded.map(({ reason, count }) => ({ reason, count })) };
  const series = side => inventory.view.groups.find(({ meta }) =>
    meta.origin.object === side.label && meta.header === side.header);
  const a = series(pair.left), b = series(pair.right);
  if (inventory.view.groups.length !== (a ? 1 : 0) + (b ? 1 : 0)) throw Error('Unexpected series in ' + path);
  if (!a || !b) return { ...out, comparison: null };

  const selection = { left: a.meta.id, right: b.meta.id, windowMs: 500 };
  const result = await analyzeSession({ files, selection });
  const { pairs: matches, ...comparison } = result.report.comparison;
  // Read the paired sentences back through the exported byte ranges only.
  const sentence = x => bytes.toString('latin1', ...x.sentence), hash = createHash('sha256');
  for (const m of matches) hash.update(`${sentence(m.left)}|${sentence(m.right)}|${m.deltaNs}\n`, 'latin1');
  const matched = ms => compareReport(inventory.view, a.meta.id, b.meta.id, ms).comparison.matched;
  Object.assign(out, {
    comparison, pairSha256: hash.digest('hex'),
    windows: { 100: matched(100), 250: matched(250), 500: comparison.matched, 1000: matched(1000) },
    reading: result.assessment.assessment.repeats, repeats: result.assessment.repeats
  });

  // Semi-synthetic control: the left series and an exact copy recorded 600 ms later.
  const iso = t => new Date(Number(t / 1000000n)).toISOString().slice(0, 19) + '.' + String(t % 1000000000n).padStart(9, '0') + 'Z ';
  const rows = a.data.flatMap(x => {
    const text = sentence(x.ref), late = x.t + 600000000n;
    return [[x.t, iso(x.t) + 'ORIGINAL: ' + text], [late, iso(late) + 'COPY: ' + text]];
  }).sort((x, y) => x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0);
  const copy = await analyzeSession({
    files: [{ name: 'copy.log', bytes: Buffer.from(rows.map(r => r[1]).join('\n') + '\n', 'latin1') }],
    selection: { left: 1, right: 2, windowMs: 500 }
  });
  out.copy = { reading: copy.assessment.assessment.repeats, lagMs: copy.assessment.repeats.lag?.medianMs ?? null };
  return out;
}

for (const path of logs) {
  let result;
  // A refusal is a result here. check.py fails if an edited block is refused.
  try { result = await run(path); } catch (error) { result = { refused: error.message }; }
  const target = join(work, 'core', basename(dirname(path)));
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, basename(path) + '.json'), JSON.stringify(result));
}
