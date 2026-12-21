// Project the candidate chains of one current MC1 view without changing it.
// An absent declaration leaves a path visible with no rule.
export function topologyRoutes(index, summary, mapped = null) {
  const registry = items => new Map((items || []).map(item => [item.id, item]));
  const d = mapped?.declaration;
  const inventory = {source:registry(d?.devices), mux:registry(d?.multiplexers), target:registry(d?.receivers)};
  const rules = registry(d?.rules);
  const lanes = [];
  let count = 0;
  for (const group of index) {
    const meta = summary.series[group.id - 1], series = mapped?.series[group.id - 1];
    for (const [i, observed] of group.paths.entries()) {
      const path = series?.paths[i];
      if (mapped && (series?.id !== meta.id || !path ||
          ['flow','object','port','s'].some(k => path.origin[k] !== observed.origin[k]) ||
          path.inRange + path.outside !== observed.count))
        throw Error('Inconsistent source map path.');
      count++;
      for (const id of path?.rules.length ? path.rules : [null])
        lanes.push({observed, meta, path, series, rule:rules.get(id)});
    }
  }
  return {inventory, lanes, count};
}
