import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { msg } from '../core/tests/support.mjs';
import { findRelays } from '../tools/relay.mjs';

// Five synthetic minutes. Two gyros measure the same turn with their own small errors.
// The INS measures nothing. It sends the last value of gyro 1 again, 300 ms later, in another sentence type.
let seed = 11;
const random = () => (seed = seed * 48271 % 2147483647) / 2147483647;
const course = s => 112 + 1.6 * Math.sin(s / 11) + 0.5 * Math.sin(s / 3.1);
const measure = first => Array.from({ length: 300 }, (_, i) => [i * 1000 + first, (course(i) + 0.5 * (random() - 0.5)).toFixed(1)]);
const gyro1 = measure(0), gyro2 = measure(400), ins = gyro1.map(([ms, v]) => [ms + 300, v]);
const lines = (rows, text) => rows.map(([ms, v]) => [ms, text(v)]);
const bytes = Buffer.from([
  ...lines(gyro1, v => `GYRO1: ${msg(`HEHDT,${v},T`)}`), ...lines(gyro2, v => `GYRO2: ${msg(`HEHDT,${v},T`)}`),
  ...lines(ins, v => `INS: ${msg(`INTHS,${v},A`)}`)
].sort((x, y) => x[0] - y[0]).map(([ms, s]) => new Date(Date.UTC(2026, 0, 1) + ms).toISOString() + ' ' + s).join('\n'));

const { series, results } = await findRelays([{ name: 'turn.txt', bytes }]);
const id = label => series.find(s => s.origin.object === label).id;
const against = label => results.find(r => r.source === id('GYRO1') && r.follower === id(label));
const copy = against('INS'), separate = against('GYRO2');
assert.deepEqual([copy.reading, copy.matched], ['repeats', copy.compared]);
assert.equal(separate.reading, 'not-found');
const count = r => `${r.matched} of ${r.compared} value changes match gyro 1`;

// The figure in the README shows the first 50 seconds of these records.
const SECONDS = 50, W = 880, H = 520, LEFT = 64, RIGHT = 24, LOW = 109.5, HIGH = 114.5, TALL = 150;
const x = ms => (LEFT + ms / 1000 / SECONDS * (W - LEFT - RIGHT)).toFixed(1);
const panel = (top, title, note, name, color, dots) => {
  const y = v => (top + TALL - (v - LOW) / (HIGH - LOW) * TALL).toFixed(1), seen = rows => rows.filter(r => r[0] < SECONDS * 1000);
  const grid = [110, 112, 114].map(v => `<path d="M${LEFT} ${y(v)}H${W - RIGHT}" stroke="#e4e4e4"/><text x="${LEFT - 10}" y="${+y(v) + 4}" text-anchor="end">${v}°</text>`);
  const steps = seen(gyro1).map(([ms, v], i) => (i ? 'H' + x(ms) + 'V' : 'M' + x(ms) + ' ') + y(v)).join('') + 'H' + (W - RIGHT);
  return `<text x="24" y="${top - 38}" class="title">${title}</text><text x="24" y="${top - 17}">${note}</text>
<g transform="translate(${W - RIGHT - 216} ${top - 21})"><path d="M0 0h22" stroke="#257de0" stroke-width="2"/><text x="29" y="4">Gyro 1</text><circle cx="100" cy="0" r="4" fill="${color}"/><text x="110" y="4">${name}</text></g>
${grid.join('')}
<path d="${steps}" fill="none" stroke="#257de0" stroke-width="2" stroke-linejoin="round"/>
${seen(dots).map(([ms, v]) => `<circle cx="${x(ms)}" cy="${y(v)}" r="4" fill="${color}" stroke="#ffffff"/>`).join('')}`;
};
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="t d" font-family="system-ui, -apple-system, 'Segoe UI', Arial, sans-serif" font-size="13" fill="#666666">
<title id="t">A repeated heading and a separate one</title>
<desc id="d">Two panels with synthetic headings over 50 seconds. In the first, every INS value lies on the line of gyro 1. In the second, the values of gyro 2 follow the same turn but scatter around the line.</desc>
<style>.title{font-size:17px;font-weight:600;fill:#191919}</style>
<rect width="${W}" height="${H}" fill="#ffffff"/>
${panel(74, 'The INS only repeats gyro 1', count(copy), 'INS', '#f47230', ins)}
${panel(306, 'Gyro 2 measures the same turn itself', count(separate), 'Gyro 2', '#00b894', gyro2)}
${[0, 10, 20, 30, 40, 50].map(s => `<text x="${x(s * 1000)}" y="478" text-anchor="${s === 50 ? 'end' : 'middle'}">${s} s</text>`).join('')}
<text x="24" y="504">Synthetic headings, first ${SECONDS} s of 300 s. Counts cover the whole record.</text>
</svg>
`;
if (process.argv[2] === '--svg') process.stdout.write(svg);
else {
  console.log(`INS | ${count(copy)} | ${copy.reading}`);
  console.log(`GYRO2 | ${count(separate)} | ${separate.reading}`);
  assert.equal(svg, readFileSync(new URL('../docs/figures/relay.svg', import.meta.url), 'utf8'), 'The stored figure differs.');
}
