import {tuRequire,tuInt} from './guards.mjs';

// TU1 coverage and sampling rules, in integer milliseconds.
export function validateGap(p){
 tuRequire(tuInt(p.maxGapMs,1,60000),'Specify an allowed sample step of 1–60000 ms.')
}
export function requireCoverage(s,begin,end,p){
  tuRequire(s.points.length>=2&&s.points[0].t-begin<=p.maxGapMs&&end-s.points.at(-1).t<=p.maxGapMs,
    'Insufficient coverage at the window edges in '+s.name+'.')
}
export function requireStep(step,gap,name){
  tuRequire(step<=gap,'Gap exceeds the declared limit in '+name+'. Narrow the window or review the source.')
}

// MC1 arrival window only. The nearest-neighbour algorithm stays in MC1.
export function matchingLimitNs(windowMs) {
  if (!Number.isInteger(windowMs) || windowMs < 1 || windowMs > 5000)
    throw RangeError('Choose a whole number of milliseconds from 1 to 5000.');
  const limit = BigInt(windowMs) * 1000000n;
  return limit;
}
