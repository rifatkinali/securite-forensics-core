// Compare the clock of the recorder with the UTC inside the position messages. See docs/REPORT.md#the-clock.
export const CLOCK = {
  minimum: 30,            // messages of one sender, fewer are not judged
  offset: 2,              // seconds, a larger typical difference is reported
  jump: 1, wholeJump: 1.9, // seconds between the minute before and after. The larger limit is for recorders that note whole seconds
  bin: 10, side: 6,       // the minute is six medians of 10 s each
  together: 60, alike: 0.5, // seconds, jumps of several senders that count as one
  slice: 600,             // seconds, senders are compared with each other in parts of this length
  part: 10,               // messages that such a part needs for a value of its own
  zones: 14, near: 120    // the largest time zone in hours, and the seconds around whole half hours or days that point to a zone or a date
};
const DAY = 86400000, WEEKS = 1024 * 7 * DAY;                     // GPS receivers count weeks modulo 1024
const middle = list => { const s = list.slice().sort((a, b) => a - b), n = s.length >> 1; return s.length % 2 ? s[n] : (s[n - 1] + s[n]) / 2; };

// Recorder minus message in seconds, and the 1024-week periods that were taken out. GGA has no date, so the nearest day counts.
// `arrival` is in milliseconds since 1970. The core has checked the time and date fields already.
export function difference(arrival, header, body) {
  const fields = body.split(','), time = (fields[0].slice(0, 2) * 3600 + fields[0].slice(2, 4) * 60 + +fields[0].slice(4)) * 1000;
  if (!header.endsWith('RMC')) {
    const gap = (((arrival - time) % DAY) + DAY) % DAY;
    return { seconds: (gap >= DAY / 2 ? gap - DAY : gap) / 1000, weeks: 0 };
  }
  const [day, month, year] = fields[8].match(/\d\d/g).map(Number);
  const gap = arrival - (Date.UTC(year + (year < 80 ? 2000 : 1900), month - 1, day) + time), weeks = Math.round(gap / WEEKS);
  return weeks && Math.abs(gap - weeks * WEEKS) < DAY ? { seconds: (gap - weeks * WEEKS) / 1000, weeks } : { seconds: gap / 1000, weeks: 0 };
}

// `samples` are { t: ns as BigInt, seconds, ref } in recorded order.
export function findJumps(samples, limit) {
  const bins = [];
  for (const [i, s] of samples.entries()) {
    const key = s.t / BigInt(CLOCK.bin * 1e9);
    if (bins.at(-1)?.key !== key) bins.push({ key, from: i, values: [] });
    bins.at(-1).values.push(s.seconds);
  }
  for (const b of bins) b.value = middle(b.values);
  const n = CLOCK.side, step = i => middle(bins.slice(i, i + n).map(b => b.value)) - middle(bins.slice(i - n, i).map(b => b.value)), jumps = [];
  for (let i = n; i + n <= bins.length;) {
    if (Math.abs(step(i)) <= limit) { i++; continue; }
    // Neighbouring places see the same jump. Take the largest step of the values among them.
    let last = i, size = step(i);
    for (let k = i; k + n <= bins.length && Math.abs(step(k)) > limit && step(k) * size > 0; k++) { last = k; if (Math.abs(step(k)) > Math.abs(size)) size = step(k); }
    let at = bins[i].from, best = -1;
    for (let k = Math.max(1, bins[i - 1].from); k < (bins[last + 1]?.from ?? samples.length); k++) {
      const d = (samples[k].seconds - samples[k - 1].seconds) * Math.sign(size);
      if (d > best) { best = d; at = k; }
    }
    jumps.push({ seconds: size, before: samples[at - 1], after: samples[at] });
    i = last + 1;
  }
  return jumps;
}

// `groups` are the series of the core.
export function clockCheck(groups) {
  const senders = [], few = [], slices = new Map();
  for (const { meta, data } of groups) {
    if (meta.kind !== 'position') continue;
    const samples = [], weeks = new Map();
    for (const x of data) {
      const d = difference(Number(x.t / 1000n) / 1000, meta.header, x.body);
      samples.push({ t: x.t, seconds: d.seconds, ref: x.ref });
      weeks.set(d.weeks, (weeks.get(d.weeks) ?? 0) + 1);
    }
    if (samples.length < CLOCK.minimum) { few.push(meta.id); continue; }
    const own = new Map();
    for (const s of samples) { const k = s.t / BigInt(CLOCK.slice * 1e9); if (!own.has(k)) own.set(k, []); own.get(k).push(s.seconds); }
    const parts = [...own.values()].filter(v => v.length >= CLOCK.part).map(middle);                 // a slow excursion shows neither in the middle value nor at the ends
    for (const [k, v] of own) slices.set(k, [...(slices.get(k) ?? []), { value: middle(v), dated: meta.header.endsWith('RMC') }]);
    const sorted = samples.map(s => s.seconds).sort((a, b) => a - b), at = p => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
    const whole = samples.every(s => s.t % 1000000000n === 0n);
    const place = s => ({ ns: String(s.t), ref: s.ref });
    senders.push({ id: meta.id, count: samples.length, typical: middle(sorted), low: at(0.05), high: at(0.95), whole,
      start: middle(samples.slice(0, CLOCK.minimum).map(s => s.seconds)), end: middle(samples.slice(-CLOCK.minimum).map(s => s.seconds)),
      least: Math.min(middle(sorted), ...parts), most: Math.max(middle(sorted), ...parts), dated: meta.header.endsWith('RMC'), weeks: [...weeks].sort((a, b) => b[1] - a[1])[0][0],
      jumps: findJumps(samples, whole ? CLOCK.wholeJump : CLOCK.jump).map(j => ({ seconds: j.seconds, before: place(j.before), after: place(j.after) })) });
  }
  if (!senders.length) return { rules: CLOCK, reading: 'none', senders, few, jumps: [], offset: null, zone: null, days: null, swapped: false };

  // GGA has no date, so it cannot show an error of whole days. It takes the days from the senders with a date.
  const day = DAY / 1000, days = x => Math.round(x / day), sameDay = (x, dated) => (dated.length ? x + days(middle(dated) - x) * day : x), dates = senders.filter(s => s.dated).map(s => s.typical);
  // A jump that all senders show at the same time points to the recorder, a jump of one sender to that sender.
  const jumps = [];
  for (const s of senders) for (const j of s.jumps) {
    const same = jumps.find(q => !q.ids.includes(s.id) && Math.abs(Number(BigInt(q.ns) - BigInt(j.after.ns))) <= CLOCK.together * 1e9 && Math.abs(q.seconds - j.seconds) <= CLOCK.alike);
    if (same) same.ids.push(s.id); else jumps.push({ ns: j.after.ns, seconds: j.seconds, ids: [s.id] });
  }
  for (const j of jumps) {
    const whole = days(j.seconds) && Math.abs(j.seconds - days(j.seconds) * day) <= CLOCK.jump;
    const present = senders.filter(s => j.ids.includes(s.id) || (s.dated || !whole) && groups.find(g => g.meta.id === s.id).data.some(x => Math.abs(Number(x.t - BigInt(j.ns))) <= CLOCK.together * 1e9));
    j.of = present.length;
  }
  jumps.sort((a, b) => (BigInt(a.ns) < BigInt(b.ns) ? -1 : 1));

  // Senders disagree if they usually differ at the same time. A clock that was set does not make them disagree.
  const spreads = [...slices.values()].filter(v => v.length > 1).map(v => {
    const dated = v.filter(x => x.dated).map(x => x.value), all = v.map(x => (x.dated ? x.value : sameDay(x.value, dated)));
    return Math.max(...all) - Math.min(...all);
  }), spread = spreads.length ? middle(spreads) : 0;
  const values = senders.flatMap(s => [s.typical, s.start, s.end, s.least, s.most].map(x => (s.dated ? x : sameDay(x, dates)))), low = Math.min(...values), high = Math.max(...values);
  const varies = jumps.length > 0 || senders.some(s => Math.max(s.start, s.end, s.most) - Math.min(s.start, s.end, s.least) > CLOCK.jump);
  const offset = senders.reduce((a, s) => (Math.abs(s.typical) > Math.abs(a) ? s.typical : a), 0), half = Math.round(offset / 1800);
  const near = (step, n) => n && Math.abs(offset - n * step) <= CLOCK.near, count = near(day, days(offset)) ? days(offset) : null, worst = senders.find(s => s.typical === offset);
  // Do the recorder and the message have the same date with the day and the month exchanged?
  const own = groups.find(g => g.meta.id === worst.id).data[0], [a, b] = [Number(own.t / 1000000n), Number(own.t / 1000000n) - worst.start * 1000].map(t => new Date(t));
  return { rules: CLOCK, reading: Math.max(-low, high) <= CLOCK.offset ? 'agrees' : spread > CLOCK.offset ? 'mixed' : 'differs', offset, range: [low, high], varies,
    zone: near(1800, half) && Math.abs(half) <= CLOCK.zones * 2 ? half / 2 : null, days: count,
    swapped: count !== null && a.getUTCDate() !== b.getUTCDate() && a.getUTCDate() === b.getUTCMonth() + 1 && a.getUTCMonth() + 1 === b.getUTCDate() && a.getUTCFullYear() === b.getUTCFullYear(), senders, few, jumps };
}
