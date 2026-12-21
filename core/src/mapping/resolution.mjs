import {key} from './path.mjs';
import {readDeclaration} from './declarations.mjs';

// Count exact observed paths against the declared validity interval.
// Never assign a device from port grouping alone.
export function sourceMapping(view, bytes, sha256, vessel) {
  const {declaration, index, start, end, v2} = readDeclaration(bytes, sha256, vessel);
  // Pooling changes group metadata only. Count the original samples first so
  // each exact path needs just one lookup, even for many conflicting rules.
  function resolve({meta, data}) {
    const counts = new Map();
    for (const sample of data) {
      const k = key(sample);
      if (!counts.has(k)) counts.set(k, {origin:{...sample.origin}, inRange:0, outside:0});
      const path = counts.get(k);
      if (sample.t >= start && sample.t < end) path.inRange++;
      else path.outside++;
    }
    const paths = [];
    let status, first;
    for (const [k, path] of counts) {
      const candidates = path.inRange ? (index.get(k) || []) : [];
      const [rule] = candidates;
      path.rules = candidates.map(r => r.id);
      if (!path.inRange) path.status = 'outside';
      else if (path.outside) path.status = 'mixed';
      else if (!rule) path.status = 'unmatched';
      else if (candidates.length > 1) path.status = 'conflict';
      else path.status = rule.device === null ? 'unknown' : 'declared';

      if (!paths.length) {
        status = path.status;
        first = rule;
      } else if (status !== path.status ||
          ((status === 'declared' || status === 'unknown') &&
           (first.device !== rule.device || first.multiplexer !== rule.multiplexer || first.receiver !== rule.receiver))) {
        status = 'mixed';
      }
      paths.push(path);
    }
    return {id:meta.id, status, device:status === 'declared' ? first.device : null, paths};
  }
  // Retain all candidates for the observed paths (even for ambiguous results).
  // The digest identifies the original file, not this session-specific excerpt.
  const series = view.groups.map(resolve);
  const referenced = new Set();
  for (const s of series) for (const p of s.paths) for (const id of p.rules) referenced.add(id);
  const rules = declaration.rules.filter(r => referenced.has(r.id));
  const deviceIds = new Set(rules.map(r => r.device));
  const receiverIds = new Set(rules.map(r => r.receiver));
  const muxIds = new Set(rules.map(r => r.multiplexer));
  return {
    schema:v2 ? 'SECURITE-SM1-RESULT/2' : 'SECURITE-SM1-RESULT/1', sha256, confirmedVessel:vessel,
    declaration:{
      ...declaration, rules,
      ...(v2 ? {receivers:declaration.receivers.filter(r => receiverIds.has(r.id))} : {}),
      devices:declaration.devices.filter(d => deviceIds.has(d.id)),
      multiplexers:declaration.multiplexers.filter(m => muxIds.has(m.id))
    },
    series,
    scope:'SHA-256 identifies the full input. Declaration includes only candidates for exact observed paths with arrivals in [validFrom, validUntil). Operator declarations do not verify vessel or device identity, independence, timing accuracy or cause.'
  };
}
