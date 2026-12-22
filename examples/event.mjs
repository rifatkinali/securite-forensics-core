// Twenty synthetic minutes before an event. GPS 2 drifts away for four minutes, GPS 1 is silent for 45 s,
// the second gyro runs off by 4 degrees and the ECDIS sends the heading of the first gyro again.
const msg = s => '$' + s + '*' + [...s].reduce((a, x) => a ^ x.charCodeAt(0), 0).toString(16).toUpperCase().padStart(2, '0');
export function syntheticEvent() {
  let seed = 5;
  const random = () => (seed = seed * 48271 % 2147483647) / 2147483647, error = size => size * (random() - 0.5), START = Date.UTC(2026, 0, 1, 2);
  const time = ms => new Date(START + ms).toISOString(), pad = (v, n) => String(v).padStart(n, '0');
  const course = s => 214 + 3 * Math.sin(s / 40) + 0.6 * Math.sin(s / 7);
  const angle = (v, n) => pad(Math.floor(v), n) + pad(((v % 1) * 60).toFixed(4), 7);
  const rmc = (ms, north, east) => msg(`GPRMC,${time(ms).slice(11, 19).replaceAll(':', '')}.00,A,${angle(40 + north / 111195, 2)},N,${angle(28.9 + east / 85180, 3)},E,9.7,214.0,010126,,,A`);
  const lines = [], send = (ms, label, sentence) => lines.push([ms, `${time(ms)} ${label}: ${sentence}`]);
  for (let s = 0; s < 1200; s++) {
    const ms = s * 1000, north = -4.1 * s, east = -2.8 * s;
    const drift = s < 700 || s >= 940 ? 0 : (s - 700) * 1.5, off = s < 900 ? 0 : Math.min(4, (s - 900) / 20);
    const gyro = (course(s) + error(0.4)).toFixed(1);
    send(ms, 'GYRO1', msg(`HEHDT,${gyro},T`));
    send(ms + 200, 'ECDIS', msg(`EITHS,${gyro},A`));
    send(ms + 350, 'GYRO2', msg(`HEHDT,${(course(s) + off + error(0.4)).toFixed(1)},T`));
    if (s < 300 || s >= 345) send(ms + 50, 'GPS1', rmc(ms, north + error(3), east + error(3)));
    send(ms + 100, 'GPS2', rmc(ms, north + error(3), east + drift + error(3)));
  }
  return { name: 'synthetic-event.txt', bytes: new TextEncoder().encode(lines.sort((x, y) => x[0] - y[0]).map(x => x[1]).join('\n')) };
}
