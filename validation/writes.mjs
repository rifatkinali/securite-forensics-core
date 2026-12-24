// Run the report on control commands on one capture, without a time and at given moments. See docs/ATTACK_CHECK.md.
// Usage: node writes.mjs CAPTURE LIST MOMENT...      LIST is a list of the ship. Each moment is in nanoseconds. Prints JSON.
import { readFileSync } from 'node:fs';
import { inspectNetwork } from '../tools/network.mjs';
import { renderNetwork } from '../tools/network-page.mjs';
import { readShip } from '../tools/ship.mjs';

const [capture, list, ...moments] = process.argv.slice(2), ship = readShip(readFileSync(list, 'utf8'));
const row = c => ({ client: c.client, server: c.server, unit: c.unit, code: c.code, address: c.address, count: c.count, times: c.times, done: c.done, refused: c.refused, signs: c.signs });
const all = inspectNetwork([capture]), out = { sha256: all.files[0].sha256, packets: all.packets, reading: all.reading, notes: all.notes, commands: all.commands.map(row), moments: [] };
for (const at of moments) {
  const d = inspectNetwork([capture], { at: BigInt(at), ship }), { from, to, t } = d.moment, near = (a, b = a) => b.t >= from && a.t <= to;
  const page = renderNetwork(d).replace(/<style[\s\S]*?<\/style>/, ''), glance = /At a glance<\/h2>([\s\S]*?)<\/ul>/.exec(page)?.[1] ?? '';
  out.moments.push({ at, known: Math.round(d.moment.history), reading: d.reading,
    commands: d.commands.filter(c => c.start <= t).map(c => ({ ...row(c), first: c.first, marks: (c.marks ?? []).slice(0, 5) })),
    senders: d.senders.map(s => ({ address: s.address, fresh: s.fresh, first: s.first })), listed: d.ship.senders.map(s => ({ address: s.address, status: s.status, outsideWork: s.outsideWork })),
    doubles: d.doubles.filter(x => near(x.macs[1].first)).map(x => x.address), scans: d.scans.filter(s => near(s.first, s.last)).map(s => s.client), contacts: d.contacts.filter(c => c.fresh).map(c => `${c.client} > ${c.server}`), floods: d.floods.filter(f => near(f.first, f.last)).length,
    glance: [...glance.matchAll(/<li>([\s\S]*?)<\/li>/g)].map(m => m[1].replace(/<[^>]+>/g, '').replaceAll('&amp;', '&').trim()) });
}
process.stdout.write(JSON.stringify(out));
