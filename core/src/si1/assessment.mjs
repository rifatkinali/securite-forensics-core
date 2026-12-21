// Describe the selected evidence without assigning a physical identity or score.
export function assessEvidence(o, declarations) {
  let fields;
  if (!o.matched) fields = 'no-pairs';
  else if (!o.comparableFields) fields = 'different-formats';
  else if (!o.identical) fields = 'no-identical';
  else if (o.identical === 1) fields = 'one-identical';
  else fields = o.distinctIdenticalBodies > 1 ? 'repeated-varied' : 'repeated-single';

  let recording = 'no-observed-overlap';
  if (o.samePacketPairs) recording = 'shared-packet';
  else if (o.samePathPairs) recording = 'shared-path';
  else if (o.sameFlowPairs) recording = 'shared-flow';
  else if (o.sharedPaths || o.sharedFlows) recording = 'shared-in-session';

  const reasons = [];
  if (declarations.device === 'same') reasons.push('Both routes name the same source. Treat them as one declared source when seeking corroboration.');
  if (declarations.device === 'different') reasons.push('The map names two devices. Their upstream inputs could still be shared.');
  if (declarations.device === 'unresolved') reasons.push('There is no unambiguous device declaration covering both series in full.');
  if (declarations.multiplexer === 'same') reasons.push('Both routes pass through the same declared multiplexer.');
  if (declarations.receiver === 'same') reasons.push('The declared destination is shared. This alone says nothing about the source.');
  if (recording !== 'no-observed-overlap') reasons.push({
    'shared-packet':'Some paired observations were carried in the same captured packet.',
    'shared-path':'Some pairs share an exact labelled recording path.',
    'shared-flow':'Some pairs share a UDP flow despite having different recorded paths.',
    'shared-in-session':'The series overlap in the session inventory, but no matched pair shares a path or UDP flow.'
  }[recording]);
  reasons.push({
    'no-pairs':'No matched pairs at this window. There is no paired field evidence.',
    'different-formats':'The sentence formats differ. A field-by-field identity test would be misleading.',
    'no-identical':'No paired field strings match exactly. Formatting or timing differences can change them.',
    'one-identical':'One exact field match is too little to establish a repeated feed.',
    'repeated-single':'One field string repeats. Constant output can produce this pattern.',
    'repeated-varied':'Multiple distinct field strings recur on both sides. Check for forwarding or duplication.'
  }[fields]);
  return {
    independence:'unverified', recording, fields, reasons,
    scope:'These records cannot verify physical independence. Check antenna, upstream feed, clock and power dependencies against installation records.'
  };
}
