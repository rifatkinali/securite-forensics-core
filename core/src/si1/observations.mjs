// Descriptive counts only. These observations cannot identify a device or prove
// source independence. The worker serializes this function without module scope.
export function independenceObservations(view, report) {
  const c = report.comparison;
  if (c === null) return null;

  // Keep the original path under port grouping. Header is deliberately omitted
  // so two different sentence types on one recorded path can be recognized.
  function pathKey({layout, origin}) {
    return JSON.stringify([layout, origin.flow, origin.object, origin.port, origin.s]);
  }
  function refKey({file, sentence}) {
    return file + ':' + sentence[0] + ':' + sentence[1];
  }
  function index(id) {
    const group = view.groups[id - 1];
    if (group?.meta.id !== id) throw Error('Comparison series unavailable in this view.');
    const paths = new Set(), flows = new Set(), samples = new Map();
    for (const sample of group.data) {
      paths.add(pathKey(sample));
      if (sample.origin.flow) flows.add(sample.origin.flow);
      samples.set(refKey(sample.ref), sample);
    }
    return {header:group.meta.header, paths, flows, samples};
  }
  function intersection(a, b) {
    let count = 0;
    for (const key of a) if (b.has(key)) count++;
    return count;
  }
  function lookup(series, ref) {
    const sample = series.samples.get(refKey(ref));
    if (!sample || sample.seg !== ref.seg || sample.ref.packet !== ref.packet ||
        (sample.origin.flow ?? null) !== ref.flow || String(sample.t) !== ref.tNs)
      throw Error('Pair reference does not match the current recording.');
    return sample;
  }

  const [a,b] = c.series.map(index);
  const comparableFields = a.header.slice(2) === b.header.slice(2);
  const pcap = view.summary.clock === 'PCAP';
  const examples = {samePath:null, samePacket:null, identical:null, different:null};
  const bodies = new Set();
  const longestRun = {length:0, firstPair:null, lastPair:null};
  let samePathPairs = 0, samePacketPairs = 0, sameFlowPairs = 0;
  let run = 0, segment = null;
  for (const [i,pair] of c.pairs.entries()) {
    const number = i + 1;
    const left = lookup(a,pair.left), right = lookup(b,pair.right);
    if (pathKey(left) === pathKey(right)) {
      samePathPairs++;
      examples.samePath ??= number;
    }
    if (left.origin.flow && left.origin.flow === right.origin.flow) sameFlowPairs++;
    if (left.ref.packet != null && left.ref.packet === right.ref.packet && left.ref.file === right.ref.file) {
      samePacketPairs++;
      examples.samePacket ??= number;
    }

    // Count adjacent MC1 pairs within one continuity segment. Intervening
    // unpaired samples do not break this run. Keep the earliest run on ties.
    if (!comparableFields) continue;
    if (segment !== left.seg) run = 0;
    segment = left.seg;
    if (!pair.identical) {
      examples.different ??= number;
      run = 0;
      continue;
    }
    examples.identical ??= number;
    bodies.add(left.body);
    if (++run > longestRun.length) {
      longestRun.length = run;
      longestRun.firstPair = number - run + 1;
      longestRun.lastPair = number;
    }
  }
  return {
    series:[...c.series], windowMs:c.windowMs, matched:c.matched, identical:c.identical,
    comparableFields, samePathPairs, samePacketPairs,
    sharedPaths:intersection(a.paths,b.paths), paths:[a.paths.size,b.paths.size],
    sharedFlows:pcap ? intersection(a.flows,b.flows) : null, sameFlowPairs:pcap ? sameFlowPairs : null,
    distinctIdenticalBodies:comparableFields ? bodies.size : null,
    longestRun:comparableFields ? longestRun : null, examples
  };
}
