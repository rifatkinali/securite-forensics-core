// Forty synthetic minutes with a grounding. Not a real ship. The ship steers a track, the watch changes to manual steering and
// orders starboard rudder and half ahead. The rudder and the engine follow. The ship stops within half a minute.
const msg = s => '$' + s + '*' + [...s].reduce((a, x) => a ^ x.charCodeAt(0), 0).toString(16).toUpperCase().padStart(2, '0');
export const ACCIDENT = { start: Date.UTC(2026, 0, 1, 3), aground: 1500 };        // seconds after the start
export function syntheticAccident() {
  let seed = 11;
  const random = () => (seed = seed * 48271 % 2147483647) / 2147483647, error = size => size * (random() - 0.5), { start, aground } = ACCIDENT;
  const time = ms => new Date(start + ms).toISOString(), utc = s => time(s * 1000).slice(11, 19).replaceAll(':', '') + '.00', between = (x, a, b) => Math.max(a, Math.min(b, x));
  const angle = (v, n) => String(Math.floor(v)).padStart(n, '0') + ((v % 1) * 60).toFixed(4).padStart(7, '0');
  const lines = [], send = (ms, label, body) => lines.push([ms, `${time(ms)} ${label}: ${msg(body)}`]);
  let north = 0, east = 0;
  for (let s = 0; s < 2400; s++) {
    const ms = s * 1000, manual = s >= 1430, order = s < 1436 ? 0.8 * Math.sin(s / 9) : s < aground + 120 ? 20 : 0;
    // The rudder moves 4 degrees a second and starts one second after the order.
    const rudder = s < 1437 ? 0.8 * Math.sin((s - 1) / 9) : s < aground + 121 ? between((s - 1436) * 4, 0, 20) : between(20 - (s - aground - 120) * 4, 0, 20);
    const heading = 48 + between((s - 1440) * 0.6, 0, 36) + error(0.4), speed = s < aground ? 12.4 : Math.max(0, 12.4 - (s - aground) * 0.5);
    const lever = s < 1445 ? '05' : s < aground + 40 ? '03' : '00', answer = s < 1449 ? '05' : s < aground + 43 ? '03' : '00';
    const rpm = s < 1449 ? 92 : s < aground + 43 ? Math.max(60, 92 - (s - 1449) * 2) : Math.max(0, 60 - (s - aground - 43) * 3);
    north += speed * 0.5144 * Math.cos(heading * Math.PI / 180);
    east += speed * 0.5144 * Math.sin(heading * Math.PI / 180);
    send(ms + 80, 'GYRO', `HEHDT,${heading.toFixed(1)},T`);
    send(ms + 300, 'GPS', `GPRMC,${utc(s)},A,${angle(38 + north / 111195, 2)},N,${angle(20 + east / 87620, 3)},E,${speed.toFixed(1)},${heading.toFixed(1)},010126,,,A`);
    send(ms + 420, 'STEERING', `AGHTD,V,${Math.abs(order).toFixed(1)},${order < 0 ? 'L' : 'R'},${manual ? 'M' : 'T'},N,35.0,10.0,,,48.0,,,T,A,${Math.abs(heading - 48) > 10 ? 'V' : 'A'},,${heading.toFixed(1)}`);
    send(ms + 450, 'STEERING', `AGRSA,${rudder.toFixed(1)},A,,V`);
    if (s % 2 === 0) send(ms + 600, 'ENGINE', `ERRPM,S,1,${rpm.toFixed(1)},100.0,A`);
    if (s % 10 === 0 || s === 1445 || s === aground + 40) send(ms + 700, 'ENGINE', `RCETL,${utc(s)},O,${lever},30,B,1`);
    if (s % 10 === 0 || s === 1449 || s === aground + 43) send(ms + 720, 'ENGINE', `RCETL,${utc(s)},A,${answer},30,B,1`);
    if (s >= 1410 && (s % 30 === 0 || s === 1424 || s === aground + 200)) send(ms + 800, 'SOUNDER', `SDALR,${utc(1410)},003,${s < aground + 200 ? 'A' : 'V'},${s < 1424 ? 'V' : 'A'},DEPTH BELOW LIMIT`);
  }
  return { name: 'synthetic-accident.txt', bytes: new TextEncoder().encode(lines.sort((x, y) => x[0] - y[0]).map(x => x[1]).join('\n')) };
}
