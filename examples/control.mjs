// Build synthetic network captures with Modbus TCP. In each of the three stories the propulsion stops at 04:30:00. Nothing is transmitted.
export const STOP = Date.UTC(2026, 0, 1, 4, 30) / 1000, BEGIN = STOP - 1800;
// Seconds that the clocks of the two recorders are ahead of UTC.
export const AHEAD = { capture: 3.2, log: -4 };
const u16 = (...v) => Buffer.from(v.flatMap(x => [x >> 8 & 255, x & 255]));

// Packets of Ethernet, IPv4 and TCP in a classic capture file with nanoseconds.
export function network() {
  const rows = [], ports = new Map(), order = { n: 1 };
  const add = (t, src, dst, sp, dp, flags, seq, data = Buffer.alloc(0), mac = src) => {
    const address = a => a.split('.').map(Number), b = Buffer.alloc(54 + data.length);
    b.set([2, 0, ...address(dst)], 0); b.set([2, 0, ...address(mac)], 6); b.writeUInt16BE(0x800, 12);
    b[14] = 0x45; b.writeUInt16BE(40 + data.length, 16); b[23] = 6; b.set(address(src), 26); b.set(address(dst), 30);
    b.writeUInt16BE(sp, 34); b.writeUInt16BE(dp, 36); b.writeUInt32BE(seq >>> 0, 38); b[46] = 0x50; b[47] = flags; b.set(data, 54);
    rows.push({ t, n: order.n++, b });
  };
  const udp = (t, src, dst, sp, dp, data) => {
    const address = a => a.split('.').map(Number), b = Buffer.alloc(42 + data.length);
    b.set([2, 0, ...address(dst)], 0); b.set([2, 0, ...address(src)], 6); b.writeUInt16BE(0x800, 12);
    b[14] = 0x45; b.writeUInt16BE(28 + data.length, 16); b[23] = 17; b.set(address(src), 26); b.set(address(dst), 30);
    b.writeUInt16BE(sp, 34); b.writeUInt16BE(dp, 36); b.writeUInt16BE(8 + data.length, 38); b.set(data, 42);
    rows.push({ t, n: order.n++, b });
  };
  // The answer of a time server. The capture computer is `ahead` seconds ahead of it.
  const ntp = (t, server, client, ahead) => { const b = Buffer.alloc(48), utc = t - ahead; b[0] = 0x24; b[1] = 1; b.writeUInt32BE(Math.floor(utc) + 2208988800, 40); b.writeUInt32BE(Math.floor(utc % 1 * 2 ** 32), 44); udp(t, server, client, 123, 123, b); };
  const connect = (t, client, server, port = 502, answered = true) => {
    const sp = 40000 + (ports.get(client) ?? 0); ports.set(client, sp - 40000 + 1);
    const c = { client, server, sp, port, out: 1000, back: 5000, id: 0 };
    add(t, client, server, sp, port, 2, c.out++);
    if (answered) add(t + 0.001, server, client, port, sp, 0x12, c.back++); else add(t + 0.001, server, client, port, sp, 0x14, 0);
    return c;
  };
  const send = (t, c, data) => { add(t, c.client, c.server, c.sp, c.port, 0x18, c.out, data); c.out += data.length; };
  const answer = (t, c, data) => { add(t, c.server, c.client, c.port, c.sp, 0x18, c.back, data); c.back += data.length; };
  // One Modbus request and its answer. Without an answer the device is silent.
  const modbus = (t, c, unit, request, reply) => {
    const wrap = p => Buffer.concat([u16(c.id, 0, p.length + 1), Buffer.from([unit]), p]);
    send(t, c, wrap(request));
    if (reply) answer(t + 0.004, c, wrap(reply));
    c.id = c.id + 1 & 65535;
  };
  const read = (t, c, address, list, alive = true) => modbus(t, c, 1, Buffer.concat([Buffer.from([3]), u16(address, list.length)]), alive && Buffer.concat([Buffer.from([3, 2 * list.length]), u16(...list)]));
  const write = (t, c, address, value, alive = true) => { const p = Buffer.concat([Buffer.from([6]), u16(address, value)]); modbus(t, c, 1, p, alive && p); };
  const bytes = () => {
    const head = Buffer.alloc(24); head.writeUInt32LE(0xa1b23c4d, 0); head.writeUInt16LE(2, 4); head.writeUInt16LE(4, 6); head.writeUInt32LE(65535, 16); head.writeUInt32LE(1, 20);
    return Buffer.concat([head, ...rows.sort((a, b) => a.t - b.t || a.n - b.n).flatMap(({ t, b }) => {
      const h = Buffer.alloc(16), ms = Math.round(t * 1000); h.writeUInt32LE(Math.floor(ms / 1000), 0); h.writeUInt32LE(ms % 1000 * 1e6, 4); h.writeUInt32LE(b.length, 8); h.writeUInt32LE(b.length, 12);
      return [h, b];
    })]);
  };
  return { add, udp, ntp, connect, send, answer, modbus, read, write, bytes };
}

// 'stranger': an unknown computer sends the stop. 'console': the usual computer sends it. 'fault': three devices fall silent without a command.
export function syntheticNetwork(kind) {
  const n = network(), devices = ['10.10.0.11', '10.10.0.12', '10.10.0.13'], links = devices.map(d => n.connect(BEGIN, '10.10.0.2', d)), dead = t => kind === 'fault' && t >= STOP;
  for (let s = 1; s < 2400; s++) links.forEach((c, i) => {
    const t = BEGIN + s + i * 0.05, stopped = t >= STOP + 0.2 && !i && kind !== 'fault';
    n.read(t, c, 0, [i + 1, stopped ? 0 : 1, 700 + s * 7 % 5, 45, 0], !dead(t));
    if (s % 30 === 0) n.write(t + 0.02, c, 5, 60 + s / 30 % 3, !dead(t));
    if (kind === 'console' && t === STOP) n.write(STOP + 0.15, c, 1, 0);
    if (s % 64 === 0 && !i) n.ntp(t + 0.03, '10.10.0.250', '10.10.0.2', AHEAD.capture);
  });
  if (kind === 'stranger') {
    const laptop = '10.10.0.77';
    for (let k = 0; k < 12; k++) n.connect(STOP - 110 + k, laptop, '10.10.0.' + (k + 5), 502, [6, 7, 8].includes(k));
    n.write(STOP + 0.15, n.connect(STOP - 5, laptop, devices[0]), 1, 0);
  }
  return n.bytes();
}

// The navigation log of the same forty minutes, written by another recorder. The shaft slows down one second after the stop.
export function syntheticBridge(kind) {
  const msg = s => '$' + s + '*' + [...s].reduce((a, x) => a ^ x.charCodeAt(0), 0).toString(16).toUpperCase().padStart(2, '0'), lines = [], stop = STOP - AHEAD.capture;
  const send = (utc, label, body) => lines.push(`${new Date(Math.round((utc + AHEAD.log) * 1000)).toISOString()} ${label}: ${msg(body)}`), day = t => new Date(t * 1000).toISOString();
  for (let s = 0; s < 2400; s++) {
    const t = Math.floor(BEGIN - AHEAD.capture) + s, run = t < stop + 1 ? 92 : Math.max(0, 92 - (t - stop - 1) * 4), speed = t < stop + 1 ? 12.4 : Math.max(3, 12.4 - (t - stop - 1) * 0.03);
    send(t + 0.2, 'GPS', `GPRMC,${day(t).slice(11, 19).replaceAll(':', '')}.00,A,3800.0000,N,02000.0000,E,${speed.toFixed(1)},48.0,010126,,,A`);
    send(t + 0.3, 'GYRO', `HEHDT,${(48 + 0.1 * (s % 3)).toFixed(1)},T`);
    send(t + 0.6, 'ENGINE', `ERRPM,S,1,${run.toFixed(1)},100.0,A`);
    if (s % 10 === 0) send(t + 0.7, 'ENGINE', `RCETL,${day(t).slice(11, 19).replaceAll(':', '')}.00,O,05,30,B,1`);
    if (kind === 'fault' && t === Math.floor(stop) - 40) send(t + 0.8, 'POWER', `ERALR,${day(t).slice(11, 19).replaceAll(':', '')}.00,014,A,V,LOW VOLTAGE MAIN SWITCHBOARD`);
  }
  return { name: 'synthetic-bridge.txt', bytes: new TextEncoder().encode(lines.join('\n')) };
}

export const SHIP = `computer, 10.10.0.2, commands, Engine control room
device, 10.10.0.11, Propulsion control
device, 10.10.0.12, Cooling pumps
device, 10.10.0.13, Fuel supply
register, 10.10.0.11, 1, Propulsion on or off (1 = on, 0 = off)
register, 10.10.0.11, 5, Speed setting
work, 2025-12-30 09:00+00:00, 2025-12-30 12:00+00:00, any, Service visit
`;
