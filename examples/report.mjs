import assert from 'node:assert/strict';
import { inspect } from '../tools/report.mjs';
import { render } from '../tools/report-page.mjs';
import { ACCIDENT, syntheticAccident } from './accident.mjs';
import { syntheticEvent } from './event.mjs';

const data = await inspect([syntheticEvent()]);
const id = label => data.series.find(s => s.origin === label).id;
const between = (a, b) => data.pairs.find(p => [p.left, p.right].includes(id(a)) && [p.left, p.right].includes(id(b)));
const gps = between('GPS1', 'GPS2'), gyros = between('GYRO1', 'GYRO2'), silence = data.silences[0];
assert.deepEqual([data.silences.length, silence.id, silence.seconds], [1, id('GPS1'), 46]);
assert.ok(gps.median < 5 && Math.abs(gps.largest - 358.5) < 5 && gyros.largest > 3.5);
assert.deepEqual(data.groups.map(g => g.ids), [[id('GYRO1'), id('ECDIS')].sort((a, b) => a - b)]);
const clock = ns => new Date(Number(BigInt(ns) / 1000000n)).toISOString().slice(11, 19);
if (process.argv[2] === '--html') process.stdout.write(render(data));
else if (process.argv[2] === '--accident') process.stdout.write(render(await inspect([syntheticAccident()], { at: BigInt(ACCIDENT.start + ACCIDENT.aground * 1000) * 1000000n })));
else {
  console.log(`GPS1 | silent for ${silence.seconds} s from ${clock(silence.from)}`);
  console.log(`GPS1 and GPS2 | typically ${gps.median.toFixed(1)} m, at most ${gps.largest.toFixed(0)} m at ${clock(gps.at.ns)}`);
  console.log(`GYRO1 and GYRO2 | at most ${gyros.largest.toFixed(1)} degrees at ${clock(gyros.at.ns)} | ${gyros.repeat.reading}`);
  console.log(`GYRO1 and ECDIS | ${between('GYRO1', 'ECDIS').repeat.reading}`);
}
