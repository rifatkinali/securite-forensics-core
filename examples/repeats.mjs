import assert from 'node:assert/strict';
import { analyzeSession } from '../core/src/index.mjs';
import { delayedLog } from '../core/tests/support.mjs';

// Series 2 is a synthetic copy of series 1, recorded 600 ms later.
const files = [{ name: 'delayed.txt', bytes: delayedLog() }];
const result = await analyzeSession({ files, fixture: true, selection: { left: 1, right: 2, windowMs: 500 } });
const { observations, repeats, assessment } = result.assessment;
assert.equal(observations.identical, 0);
assert.equal(assessment.repeats, 'sustained');
assert.equal(assessment.independence, 'unverified');
console.log(observations.matched + ' pairs | ' + observations.identical + ' identical field strings');
console.log('Lag ' + repeats.lag.medianMs + ' ms | ' + repeats.changes.reproduced + ' of ' +
  repeats.changes.compared + ' value changes match | ' + assessment.repeats);
