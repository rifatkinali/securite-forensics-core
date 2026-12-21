// Inputs have already been validated by comparePairs.
export function separation(a, b, unit) {
  if (unit === 'deg') {
    const d = Math.abs(a - b);
    return Math.min(d, 360 - d);
  }
  // Form the complementary haversine independently, preserving resolution
  // at both ends of the range, including near-antipodal points.
  const rad = Math.PI / 180;
  const hav = x => Math.sin(x * rad / 2) ** 2;
  const cosLat = x => Math.abs(x) === 90 ? 0 : Math.cos(x * rad);
  const w = cosLat(a[0]) * cosLat(b[0]);
  const lon = Math.abs(a[1] - b[1]);
  const d = lon > 180 ? (180 - Math.abs(a[1])) + (180 - Math.abs(b[1])) : lon;
  const h = hav(a[0] - b[0]) + w * hav(d);
  const complement = hav(a[0] + b[0]) + w * hav(180 - d);
  return 2 * 6371000 * Math.atan2(Math.sqrt(h), Math.sqrt(complement));
}
