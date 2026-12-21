// SI1/2 extends the SI1/1 assessment. The paired counts, declarations and transport
// findings stay as they were. Only the reading of repeated field strings changes.
export function repeatAssessment(base, repeats) {
  if (!base) return null;
  // Measured in tests/criteria.mjs: copies reproduced at least 0.96 of the value changes.
  // Simulated independent sensors with 0.02 degrees of noise reached at most 0.66.
  const criteria = {minimumChanges:20, minimumShare:0.95, minimumRun:60};
  const r = repeats, n = x => x.toLocaleString('en-US');
  const {compared = 0, reproduced = 0, longestRun = 0} = r.changes ?? {};
  let pattern;
  if (!r.comparableFields) pattern = 'different-formats';
  else if (!r.complete) pattern = 'not-assessed';
  else if (compared >= criteria.minimumChanges && reproduced >= criteria.minimumShare * compared) pattern = 'sustained';
  else if (longestRun >= criteria.minimumRun) pattern = 'partial';
  else if (r.valueChanges < criteria.minimumChanges || (r.lag && compared < criteria.minimumChanges)) pattern = 'too-few-changes';
  else pattern = r.lag ? 'coincident' : 'none';

  const at = r.lag ? (r.lag.medianMs === 0 ? 'the same arrival time' :
    'a lag of ' + n(Math.abs(r.lag.medianMs)) + ' ms (' + (r.lag.medianMs > 0 ? 'B' : 'A') + ' later)') : '';
  const reading = {
    'different-formats':'The sentence formats differ. Exact repeats cannot be tested.',
    'not-assessed':'The repeat search stopped at its work limit. Repeats were not assessed. Use a shorter recording.',
    sustained:'One feed repeats the other. At ' + at + ', ' + n(reproduced) + ' of ' + n(compared) +
      ' value changes match exactly. Check for forwarding or duplication.',
    partial:'Part of one feed repeats the other. At ' + at + ', ' + n(longestRun) +
      ' value changes in a row match exactly. Check for a changeover or temporary forwarding.',
    'too-few-changes':(compared ? 'At ' + at + ', ' + n(reproduced) + ' of ' + n(compared) + ' value changes match exactly. ' : '') +
      'At least ' + criteria.minimumChanges + ' comparable value changes are needed to tell a repeated feed from steady output.',
    coincident:'Some field strings coincide, but at best ' + n(reproduced) + ' of ' + n(compared) +
      ' value changes match. Separate sensors reading the same quantity can produce this.',
    none:'No field string recurs at a constant lag up to 5 seconds. Reformatted values can hide a repeated feed.'
  }[pattern];

  const strong = pattern === 'sustained' || pattern === 'partial';
  const reasons = base.assessment.reasons.slice(0, -1); // The last SI1/1 reason reads the paired strings.
  const contradiction = strong && base.declarations.device === 'different';
  if (strong) reasons.unshift(reading); else reasons.push(reading);
  if (contradiction) reasons.unshift('The map names two devices, but one feed repeats the other. Check the declaration against the installation.');
  const {reference, ...rest} = base;
  return {
    ...rest, schema:'SECURITE-SI1/2', build:'0.9.23-lab', repeats:{...r, criteria},
    assessment:{...base.assessment, repeats:pattern, repeatReading:reading, contradictsMap:contradiction, reasons},
    reference:reference + ' The repeat search covers all eligible samples and ignores the pairing window. Lag is arrival in B minus arrival in A. A value change is a different position or heading in consecutive samples of the tested series.'
  };
}
