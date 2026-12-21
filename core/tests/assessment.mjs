import a from 'node:assert/strict';
import '../tools/integrity.mjs';
const {repeatAssessment: assess} = await import('../src/index.mjs');
const base = device => ({schema:'SECURITE-SI1/1', build:'0.9.22-lab', declarations:{device}, observations:{matched:3}, reference:'R.',
  assessment:{independence:'unverified', fields:'no-identical', recording:'x', reasons:['device', 'pairs'], scope:'s'}});
const found = (compared, reproduced, longestRun, more = {}) => ({comparableFields:true, complete:true, valueChanges:compared,
  lag:{medianMs:600}, changes:{compared, reproduced, longestRun}, ...more});
function check(repeats, pattern, device = 'unresolved') {
  const input = base(device), before = JSON.stringify([input, repeats]);
  const out = assess(input, repeats);
  a.equal(JSON.stringify([input, repeats]), before);
  a.equal(out.schema, 'SECURITE-SI1/2');
  a.equal(out.assessment.repeats, pattern);
  a.equal(out.assessment.independence, 'unverified'); // Never upgraded by any repeat result.
  a.equal(out.assessment.fields, 'no-identical');
  a(!out.assessment.reasons.includes('pairs'));
  a(out.assessment.reasons.includes(out.assessment.repeatReading));
  return out.assessment;
}
a.equal(assess(null, null), null);
a.equal(check(found(20,19,19), 'sustained').reasons[0].slice(0,8), 'One feed');
check(found(20,18,18), 'coincident');
check(found(19,19,19), 'too-few-changes');
check(found(1000,300,60), 'partial');
check(found(1000,300,59), 'coincident');
check(found(5,5,5,{valueChanges:900}), 'too-few-changes');
check(found(0,0,0,{valueChanges:0,lag:null,changes:undefined}), 'too-few-changes');
check(found(0,0,0,{valueChanges:20,lag:null,changes:undefined}), 'none');
check({comparableFields:true,complete:false,lag:null}, 'not-assessed');
check({comparableFields:false,complete:true,lag:null}, 'different-formats');
for (const [r, pattern] of [[found(20,20,20),'sustained'], [found(1000,300,60),'partial']]) {
  const x = check(r, pattern, 'different');
  a(x.contradictsMap && x.reasons[0].startsWith('The map names two devices, but'));
  a(!check(r, pattern, 'same').contradictsMap);
}
a(!check(found(100,60,10), 'coincident', 'different').contradictsMap);
a(check(found(20,20,20,{lag:{medianMs:-40}}), 'sustained').repeatReading.includes('40 ms (A later)'));
a(check(found(20,20,20,{lag:{medianMs:0}}), 'sustained').repeatReading.includes('the same arrival time'));
console.log('SI1/2 assessment passed · criteria limits, reading order, map contradiction and unverified independence');
