// Three synthetic network captures of 40 minutes. In each of them the propulsion stops at 04:30:00. Nothing is transmitted.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inspectNetwork } from '../tools/network.mjs';
import { renderNetwork } from '../tools/network-page.mjs';

export const STOP = Date.UTC(2026, 0, 1, 4, 30) / 1000, BEGIN = STOP - 1800;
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
  return { add, connect, send, answer, modbus, read, write, bytes };
}

// 'stranger': an unknown computer sends the stop. 'console': the usual computer sends it. 'fault': three devices fall silent without a command.
export function syntheticNetwork(kind) {
  const n = network(), devices = ['10.10.0.11', '10.10.0.12', '10.10.0.13'], links = devices.map(d => n.connect(BEGIN, '10.10.0.2', d)), dead = t => kind === 'fault' && t >= STOP;
  for (let s = 1; s < 2400; s++) links.forEach((c, i) => {
    const t = BEGIN + s + i * 0.05, stopped = t >= STOP + 0.2 && !i && kind !== 'fault';
    n.read(t, c, 0, [i + 1, stopped ? 0 : 1, 700 + s * 7 % 5, 45, 0], !dead(t));
    if (s % 30 === 0) n.write(t + 0.02, c, 5, 60 + s / 30 % 3, !dead(t));
  });
  if (kind === 'console') n.write(STOP + 0.15, links[0], 1, 0);
  if (kind === 'stranger') {
    const laptop = '10.10.0.77';
    for (let k = 0; k < 12; k++) n.connect(STOP - 110 + k, laptop, '10.10.0.' + (k + 5), 502, [6, 7, 8].includes(k));
    n.write(STOP + 0.15, n.connect(STOP - 5, laptop, devices[0]), 1, 0);
  }
  return n.bytes();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const folder = mkdtempSync(join(tmpdir(), 'securite-network-')), at = BigInt(STOP + 5) * 1000000000n, shown = process.argv[2]?.slice(2);
  try {
    for (const kind of ['stranger', 'console', 'fault']) {
      const path = join(folder, kind + '.pcap');
      writeFileSync(path, syntheticNetwork(kind));
      const data = inspectNetwork([path], { at }), before = data.commands.filter(c => c.start <= data.moment.t), stop = before.find(c => c.address === 1);
      assert.equal(data.reading, { stranger: 'new', console: 'new', fault: 'usual' }[kind]);
      assert.deepEqual(stop?.signs ?? [], { stranger: ['sender', 'target'], console: ['target'], fault: [] }[kind]);
      assert.deepEqual(data.silences.map(s => s.devices.length), kind === 'fault' ? [3] : []);
      if (shown === kind) process.stdout.write(renderNetwork(data));
      else if (!shown) console.log(`${kind} | ${stop ? `${stop.client} sent register 1 = ${stop.runs[0].value} to ${stop.server}, new: ${stop.signs.join(', ')}` : 'no unusual command'} | silent together: ${data.silences[0]?.devices.length ?? 0}`);
    }
  } finally { rmSync(folder, { recursive: true }); }
}
