import {key} from './path.mjs';
import {readDeclaration} from './declarations.mjs';

// Which declared rules were exercised by this recording? sourceMapping keeps only
// the rules it used, so a declared path without observations is reported here.
export function sourceCoverage(view, bytes, sha256, vessel) {
  const {declaration, start, end} = readDeclaration(bytes, sha256, vessel);
  const seen = new Map();
  for (const {data} of view.groups) for (const x of data) {
    const k = key(x);
    if (!seen.has(k)) seen.set(k, {inRange:0, outside:0});
    seen.get(k)[x.t >= start && x.t < end ? 'inRange' : 'outside']++;
  }
  // Session totals count checksum-valid sentences, including the ones that MC1 rejected.
  const headers = view.summary.headers;
  const rules = declaration.rules.map(r => {
    const {inRange, outside} = seen.get(key(r)) || {inRange:0, outside:0};
    return {
      id:r.id, status:inRange ? 'observed' : outside ? 'outside-only' : 'no-eligible-observation',
      header:r.header, layout:r.layout, origin:r.origin,
      device:r.device, multiplexer:r.multiplexer, ...('receiver' in r ? {receiver:r.receiver} : {}),
      inRange, outside,
      headerInSession:(headers['raw:' + r.header] || 0) + (headers['TAG:' + r.header] || 0)
    };
  });
  const observed = rules.filter(r => r.status === 'observed').length;
  return {declared:rules.length, observed, missing:rules.length - observed, rules};
}

// A separate export, because the MC1 and SM1 bytes must not change.
export function coverageReport(summary, mapped, coverage) {
  const {vessel, revision, validFrom, validUntil} = mapped.declaration;
  return {
    schema:'SECURITE-SM1-COVERAGE/1', build:'0.9.23-lab', fixture:summary.fixture, mapSha256:mapped.sha256,
    vessel, revision, validFrom, validUntil,
    files:summary.files.map(({file, name, sha256}) => ({file, name, sha256})), ...coverage,
    scope:'Counts eligible MC1 observations on each declared path. A rule without observations does not establish that a device was absent or failed.'
  };
}
