// MC1 keeps each series in arrival order. Use the original samples even when
// group metadata masks source ports. No operator declaration filters this index.
export function topologyIndex(view) {
  if (!Array.isArray(view?.groups)) throw Error('Open a session before inspecting paths.');
  return view.groups.map((group, i) => {
    const {meta, data} = group || {};
    if (meta?.id !== i + 1 || !Array.isArray(data) || !data.length || meta.count !== data.length)
      throw Error('Invalid MC1 series for the path index.');
    const paths = new Map();
    for (const sample of data) {
      const {origin, t} = sample;
      if (sample.header !== meta.header || sample.layout !== meta.layout || typeof t !== 'bigint' || !origin)
        throw Error('Inconsistent observation in MC1 series.');
      const key = JSON.stringify([origin.flow, origin.port, origin.object, origin.s]);
      let path = paths.get(key);
      if (!path) {
        path = {origin:{...origin}, count:0, firstNs:String(t), lastNs:null};
        paths.set(key, path);
      }
      path.count++;
      path.lastNs = String(t);
    }
    if (paths.size !== meta.paths) throw Error('MC1 path count mismatch.');
    return {id:meta.id, paths:[...paths.values()]};
  });
}

// Return a bounded page, with counts and times for the entire selected path.
// This also includes unpaired samples and arrivals outside a map's validity.
export function topologyEvidence(view, seriesId, origin, offset) {
  if (!Array.isArray(view?.groups) || !Number.isSafeInteger(seriesId) || seriesId < 1)
    throw Error('Choose a series from the current session.');
  const group = view.groups[seriesId - 1];
  if (group?.meta?.id !== seriesId || !Array.isArray(group.data) || !group.data.length ||
      group.meta.count !== group.data.length)
    throw Error('Series unavailable in the current view.');
  if (!Number.isSafeInteger(offset) || offset < 0)
    throw Error('Invalid observation offset.');
  const keys = origin && typeof origin === 'object' && !Array.isArray(origin) ? Reflect.ownKeys(origin) : [];
  if (!keys.length || !keys.every(k => ['flow','port','object','s'].includes(k) &&
      typeof origin[k] === 'string' && origin[k].length > 0))
    throw Error('Choose an exact recorded path.');

  const rows = [];
  let count = 0, first, last;
  for (const sample of group.data) {
    const path = sample.origin;
    if (sample.header !== group.meta.header || sample.layout !== group.meta.layout ||
        typeof sample.t !== 'bigint' || !path)
      throw Error('Inconsistent observation in MC1 series.');
    if (Object.keys(path).length !== keys.length ||
        !keys.every(k => Object.hasOwn(path,k) && path[k] === origin[k])) continue;
    if (count === 0) first = sample.t;
    last = sample.t;
    count++;
    if (count <= offset || rows.length === 10) continue;

    const {file, packet, line, range, sentence} = sample.ref;
    rows.push({
      file, packet, line, range:[...range], sentence:[...sentence],
      tNs:String(sample.t), seg:sample.seg, flow:path.flow ?? null,
      header:sample.header, kind:sample.kind, value:Array.isArray(sample.v) ? [...sample.v] : sample.v
    });
  }
  if (!count) throw Error('Path unavailable in the selected series.');
  if (offset >= count) throw Error('Observation offset outside the selected path.');
  return {count, firstNs:String(first), lastNs:String(last), offset, rows};
}
