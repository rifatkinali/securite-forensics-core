import assert from 'node:assert/strict';
import '../tools/integrity.mjs';
import {file, capture, msg} from './support.mjs';
const {compareSession, compareView, compareReport, repeatObservations: find} = await import('../src/index.mjs');

const T0 = Date.parse('2026-01-01T00:00:00Z');
const stamp = ms => new Date(T0 + ms).toISOString();
function log(rows) {
  rows.sort((x, y) => x[0] - y[0]);
  return Buffer.from(rows.map(([ms, port, body]) => stamp(ms) + ' NAV COM' + port + ': ' + msg(body)).join('\n'));
}
const viewOf = (bytes, pool = false) => compareView(compareSession([file('test', bytes)]), pool);
function check(bytes, ms = 500, series = [1,2]) {
  const view = viewOf(bytes), report = compareReport(view, ...series, ms), before = JSON.stringify(report);
  const out = find(view, report);
  assert.equal(JSON.stringify(report), before);
  assert.deepEqual(JSON.parse(JSON.stringify(out)), out);
  if (out.lag) {
    assert.equal(out.same + out.different + out.unaligned, out.tested);
    assert(out.lag.minMs <= out.lag.medianMs && out.lag.medianMs <= out.lag.maxMs);
    for (const [key, equal] of [['first',true],['last',true],['different',false]]) {
      const pair = out.examples[key];
      if (!pair) continue;
      const body = x => bytes.subarray(...x.sentence).toString('latin1').slice(6, -3);
      assert.equal(body(pair.left) === body(pair.right), equal, key);
    }
  }
  return out;
}
const heading = i => (100 + i * .13).toFixed(1);
const feed = (port, period, delay, n = 200, h = heading) =>
  Array.from({length:n}, (_, i) => [i * period + delay, port, 'HEHDT,' + h(i) + ',T']);

// The 0.9.22 paired count is zero in several of these. The lag search finds all of them.
for (const [period, delay] of [[1000,20],[1000,400],[1000,600],[1000,1200],[200,120],[100,20],[100,60],[100,150],[1000,4900]]) {
  const bytes = log([...feed(1, period, 0), ...feed(2, period, delay)]);
  const out = check(bytes);
  assert.equal(out.lag.medianMs, delay);
  assert.equal(out.different, 0);
  assert.equal(out.changes.reproduced, out.changes.compared);
  assert(out.changes.compared > 100);
  assert.deepEqual(check(bytes, 100), out);
  assert.deepEqual(check(bytes, 5000), out);
  const back = check(bytes, 500, [2,1]); // Exchanging A and B only changes the sign.
  assert.equal(back.lag.medianMs, -delay);
  assert.deepEqual(back.changes, out.changes);
}
const delayed = viewOf(log([...feed(1, 1000, 0), ...feed(2, 1000, 600)]));
assert.equal(compareReport(delayed, 1, 2, 500).comparison.identical, 0);

// Thinned by a multiplexer, on either side.
for (const thinA of [false, true]) {
  const slow = feed(thinA ? 1 : 2, 100, thinA ? 0 : 240).filter((_, i) => i % 5 === 0);
  const fast = feed(thinA ? 2 : 1, 100, thinA ? 240 : 0);
  const out = check(log([...slow, ...fast]));
  assert.equal(out.lag.medianMs, 240);
  assert.equal(out.testedSeries, thinA ? 1 : 2);
  assert.deepEqual([out.tested, out.same, out.different], [40, 40, 0]);
}

// A value that never changes fits every lag. No lag is reported.
const steady = check(log([...feed(1, 1000, 0, 100, () => '90.0'), ...feed(2, 1000, 30, 100, () => '90.0')]));
assert.deepEqual([steady.complete, steady.valueChanges, steady.lag], [true, 0, null]);
assert.equal(check(log([...feed(1, 1000, 0), ...feed(2, 1000, 30, 200, i => (200 + i * .13).toFixed(1))])).lag, null);

// Reformatted text is a documented blind spot. It must not be read as an exact repeat.
assert.equal(check(log([...feed(1, 1000, 0), ...feed(2, 1000, 30, 200, i => (100 + i * .13).toFixed(3))])).lag, null);
// Different sentence types are not compared, and THS/HDT stay separate.
const ths = log([[0,1,'HEHDT,1.0,T'],[10,2,'HETHS,1.0,A']]);
assert.deepEqual(check(ths), {searchMs:5000, comparableFields:false, complete:true, lag:null});

// Forwarded for only part of the session, with another sensor before and after.
const own = i => (101 + i * .13 + (i * 7919 % 13) / 10).toFixed(1);
const switched = check(log([...feed(1, 1000, 0, 600),
  ...feed(2, 1000, 0, 600).map(([ms], i) => i >= 300 && i < 400 ? [ms + 730, 2, 'HEHDT,' + heading(i) + ',T'] : [ms + 30, 2, 'HEHDT,' + own(i) + ',T'])]));
assert.equal(switched.lag.medianMs, 730);
assert(switched.changes.longestRun >= 95 && switched.changes.longestRun <= 110);
assert(switched.different > 400);
// Here the second sensor agrees more often in total, but never for long. The run still wins.
const near = i => (100 + i * .13 + (i % 5 < 2 ? .3 : 0)).toFixed(1);
const masked = check(log([...feed(1, 1000, 0, 600),
  ...feed(2, 1000, 0, 600).map(([ms], i) => i >= 300 && i < 400 ? [ms + 2730, 2, 'HEHDT,' + heading(i) + ',T'] : [ms + 30, 2, 'HEHDT,' + near(i) + ',T'])]));
assert.equal(masked.lag.medianMs, 2730);
assert(masked.changes.longestRun >= 90);

// Neither runs nor alignments cross a gap over ten seconds.
const gap = rows => rows.map(([ms, ...x], i) => [ms + (i >= 100 ? 60000 : 0), ...x]);
const split = check(log([...gap(feed(1, 1000, 0)), ...gap(feed(2, 1000, 600))]));
assert.equal(split.changes.reproduced, split.changes.compared);
assert.equal(split.changes.longestRun, 99);
assert.equal(split.changes.compared, 198);

// Two strings at one instant give no unique counterpart. They are not counted as equal.
const double = check(log([...feed(1, 1000, 0), ...feed(1, 1000, 0, 200, i => (300 - i * .1).toFixed(1)), ...feed(2, 1000, 600)]));
assert.deepEqual([double.lag, double.same], [null, undefined]);

// Packets: original flows stay in the references. Work beyond the limit is reported.
const frames = [];
for (let i = 0; i < 40; i++) for (const [port, ns] of [[10,0],[11,600e6]])
  frames.push([1000 + i, ns, port, msg('HEHDT,' + heading(i) + ',T')]);
const packets = check(capture(...frames));
assert.equal(packets.lag.medianMs, 600);
assert.notEqual(packets.examples.first.left.flow, packets.examples.first.right.flow);
assert(packets.examples.first.left.packet && packets.examples.first.right.packet);
const burst = id => ({meta:{id, header:'HEHDT'}, data:Array.from({length:30000}, (_, i) =>
  ({t:BigInt(i * 1000), seg:1, body:i % 2 + '.0,T', v:i % 2, ref:{}, origin:{}}))});
assert.deepEqual(find({groups:[burst(1), burst(2)]}, {comparison:{series:[1,2]}}),
  {searchMs:5000, comparableFields:true, complete:false, lag:null});
assert.equal(find(viewOf(ths), {comparison:null}), null);
console.log('Repeat search passed · nine lags, window independence, thinning, changeover, gaps, steady output, original references and work limit');
