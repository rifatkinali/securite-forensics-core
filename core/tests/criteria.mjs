// Where do the 0.95 share and 60-change run come from? Seeded headings from one ship.
// Copies share the sensor text. Independent sensors share only the ship's motion.
import assert from 'node:assert/strict';
import '../tools/integrity.mjs';
const {repeatObservations: find} = await import('../src/index.mjs');
// Generator: mulberry32 by Tommy Ettinger (2017, CC0), in the JavaScript form published by bryc (public domain).
// https://gist.github.com/tommyettinger/46a874533244883189143505d203312c
// https://github.com/bryc/code/blob/master/jshash/PRNGs.md
let state = 1;
function random() {
  state = (state + 0x6D2B79F5) | 0;
  let t = Math.imul(state ^ state >>> 15, 1 | state);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
}
const gauss = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
const pick = list => list[Math.floor(random() * list.length)];
const text = (v, digits) => (((v % 360) + 360) % 360).toFixed(digits) + ',T';
function series(id, rows) {
  rows.sort((x, y) => x[0] - y[0]);
  return {meta:{id, header:'HEHDT'}, data:rows.map(([ms, body]) =>
    ({t:BigInt(Math.round(ms * 1e6)), seg:1, body, v:parseFloat(body), ref:{}, origin:{}}))};
}
function ship() {
  const yaw = pick([.1,.5,2]), rate = pick([0,0,.05,.3]), phase = random() * 6, period = 8 + random() * 10;
  return ms => 200 + rate * ms / 1000 + yaw * Math.sin(phase + 2 * Math.PI * ms / 1000 / period) +
    .3 * yaw * Math.sin(2 * phase + 2 * Math.PI * ms / 1000 / (3.7 * period));
}
function trial(make) {
  const r = find({groups:make().map((rows, i) => series(i + 1, rows))}, {comparison:{series:[1,2]}});
  const c = r.changes;
  return c && c.compared >= 20 ? {share:c.reproduced / c.compared, run:c.longestRun} : null;
}
function independent(digits, noise, bias) {
  const h = ship(), step = pick([100,200,1000]), delay = random() * 200, shift = random() * step;
  const [a, b] = [bias * gauss(), bias * gauss()], A = [], B = [];
  for (let i = 0; i < 600; i++) {
    const t = i * step;
    A.push([t, text(h(t) + a + noise * gauss(), digits)]);
    B.push([t + shift + delay, text(h(t + shift) + b + noise * gauss(), digits)]);
  }
  return [A, B];
}
function copy(digits, {jitter = 0, lossA = 0, lossB = 0, keep = 1, corrupt = 0}) {
  const h = ship(), step = pick([100,200,1000]), delay = random() * 2500, A = [], B = [];
  for (let i = 0; i < 600; i++) {
    const t = i * step, body = text(h(t) + .05 * gauss(), digits);
    if (random() >= lossA) A.push([t, body]);
    if (i % keep || random() < lossB) continue;
    B.push([t + delay + random() * jitter * step, random() < corrupt ? text(i, digits) : body]);
  }
  return [A, B];
}
const TRIALS = 40;
function report(name, make) {
  const runs = Array.from({length:TRIALS}, () => trial(make)).filter(Boolean);
  const shares = runs.map(x => x.share), run = Math.max(0, ...runs.map(x => x.run));
  const range = {min:Math.min(...shares), max:Math.max(...shares), run, n:runs.length};
  if (process.argv.includes('--table'))
    console.log(name.padEnd(46), String(range.n).padStart(3), range.min.toFixed(2), range.max.toFixed(2), String(run).padStart(4));
  return range;
}
let lowest = 1, highest = 0, longest = 0;
for (const digits of [1,2]) {
  for (const [name, options] of Object.entries({
    clean:{}, 'jitter up to 40% of a period':{jitter:.4}, 'jitter up to 90% of a period':{jitter:.9},
    '10% lost in B':{lossB:.1}, '10% lost in both':{lossA:.1, lossB:.1}, '1 of 10 forwarded':{keep:10},
    '1% corrupted':{corrupt:.01}
  })) {
    const r = report('copy · ' + digits + ' decimals · ' + name, () => copy(digits, options));
    assert(r.n >= TRIALS * .9);
    lowest = Math.min(lowest, r.min);
  }
  for (const noise of [.02,.05,.1,.2]) for (const bias of [0,.3]) {
    const r = report('independent · ' + digits + ' decimals · noise ' + noise + ' bias ' + bias, () => independent(digits, noise, bias));
    highest = Math.max(highest, r.max); longest = Math.max(longest, r.run);
  }
}
// Not a supported distinction. Two noise-free sensors with equal bias print the same text.
const ideal = report('independent · 1 decimal · no noise, no bias', () => independent(1, 0, 0));
assert(lowest >= .95 && highest < .8 && longest < 40, JSON.stringify({lowest, highest, longest}));
console.log('Repeat criteria measured · copies ≥ ' + lowest.toFixed(2) + ' · independent sensors ≤ ' + highest.toFixed(2) +
  ', run ≤ ' + longest + ' · ideal noise-free sensors reach ' + ideal.max.toFixed(2));
