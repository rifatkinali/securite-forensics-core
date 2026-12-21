// The same exact path fields identify declarations and observed samples.
export function key({header, layout, origin}) {
  // The JSON array preserves field boundaries and uses null for every absent field.
  return JSON.stringify([header, layout, origin.flow, origin.object, origin.port, origin.s]);
}
