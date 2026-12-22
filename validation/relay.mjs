// Run the relay search on heading pairs of separate instruments. Usage: node relay.mjs OUTPUT LOG...
// Variants, fixed together with the limits of tools/relay.mjs before the first run on ship data:
//   separate  the two instruments as recorded
//   coarse    both rounded to 0.1 degrees, as many gyros print
//   relay     the left instrument against its own values, rounded to 0.1 degrees and sent again 300 to 400 ms later
// Each variant is tested on the whole session and on parts of 275 s, the length of the merchant ship log.
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { analyzeSession } from '../core/src/index.mjs';
import { digits, follow } from '../tools/relay.mjs';

const [output, ...logs] = process.argv.slice(2), PART = 275e9;
const pairs = JSON.parse(readFileSync(new URL('sources.json', import.meta.url))).pairs;
const round = rows => rows.map(x => ({ ...x, v: Math.floor((Math.round(x.v * 100) + 5) / 10) / 10 % 360 }));
const resend = rows => round(rows).map((x, i) => ({ ...x, t: x.t + (300 + i * 7919 % 101) * 1e6 }));

for (const path of logs) {
  const id = basename(dirname(path)), pair = pairs.find(p => p.id === id);
  const { view } = await analyzeSession({ files: [{ name: basename(path), bytes: readFileSync(path) }] });
  const side = s => view.groups.find(g => g.meta.origin.object === s.label && g.meta.header === s.header);
  const found = [side(pair.left), side(pair.right)], out = [];
  if (found.every(Boolean)) {
    const start = found[0].data[0].t < found[1].data[0].t ? found[0].data[0].t : found[1].data[0].t;
    const [a, b] = found.map(g => g.data.map(x => ({ t: Number(x.t - start), v: x.v, seg: x.seg })));
    const n = found.map(g => digits(g.data.map(x => x.body.split(',')[0])));
    const [ra, rb, again] = [round(a), round(b), resend(a)];
    const tests = [['separate', a, b, ...n], ['separate', b, a, n[1], n[0]], ['coarse', ra, rb, 1, 1], ['coarse', rb, ra, 1, 1], ['relay', a, again, n[0], 1]];
    const last = Math.floor(Math.max(a.at(-1).t, b.at(-1).t) / PART);
    for (const [variant, x, y, dx, dy] of tests) {
      const run = (p, q, part) => {
        if (!p.length || !q.length) return;
        const r = follow(p, q, dx, dy);
        out.push([variant, part, r.reading, r.lagMs ?? null, r.compared ?? null, r.matched ?? null, r.run ?? null, r.olderShare ?? null]);
      };
      run(x, y, 'all');
      const cut = rows => { const parts = Array.from({ length: last + 1 }, () => []); for (const r of rows) parts[Math.floor(r.t / PART)]?.push(r); return parts; };
      const p = cut(x), q = cut(y);
      for (let i = 0; i <= last; i++) run(p[i], q[i], i);
    }
  }
  writeFileSync(join(output, id + '_' + basename(path) + '.json'), JSON.stringify(out));
}
