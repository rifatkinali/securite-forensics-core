// Read only explicit, fully covered roles. Pair values never select a rule.
export function compareDeclarations(series, mapped) {
  const roles = ['device', 'multiplexer', 'receiver'];
  const rules = new Map(mapped?.declaration.rules.map(r => [r.id,r]));
  const sides = series.map(id => {
    const group = mapped?.series[id-1];
    const status = group?.status ?? 'no-map';
    const side = {id, status, device:null, multiplexer:null, receiver:null, rules:[]};
    if (!group || group.id !== id || !['declared','unknown'].includes(status)) return side;
    const candidates = [];
    for (const p of group.paths) {
      if (p.status !== status || p.outside || !p.inRange || p.rules.length !== 1) return side;
      const r = rules.get(p.rules[0]);
      if (!r || r.device !== group.device) return side;
      candidates.push(r);
    }
    const first = candidates[0];
    if (!first || candidates.some(r => roles.some(key => r[key] !== first[key]))) return side;
    for (const role of roles) side[role] = first[role] ?? null;
    side.rules = candidates.map(r => r.id);
    return side;
  });
  const declarations = {sides};
  for (const role of roles) {
    const [a,b] = sides.map(x => x[role]);
    declarations[role] = !a || !b ? 'unresolved' : a === b ? 'same' : 'different';
  }
  return declarations;
}
