// Build S7 messages and a synthetic capture of a Siemens controller. Nothing is transmitted. Usage: node examples/siemens.mjs > capture.pcap
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { BEGIN, network } from './control.mjs';

const u16 = (...v) => Buffer.from(v.flatMap(x => [x >> 8 & 255, x & 255])), join = (...parts) => Buffer.concat(parts.map(p => (Array.isArray(p) ? Buffer.from(p) : p)));
// The frames around a message: one for the connection and one for the message. `last` is false when the message goes on in the next frame.
export const frame = (data, last = true) => join([3, 0], u16(data.length + 7), [2, 0xf0, last ? 0x80 : 0], data);
export const ask = (ref, param, data = [], kind = 1) => join([0x32, kind, 0, 0], u16(ref, param.length, data.length), param, data);
export const reply = (ref, param, data = [], error = [0, 0]) => join([0x32, 3, 0, 0], u16(ref, param.length, data.length), error, param, data);
export const extra = (ref, way, group, sub, data = [], error = 0) => ask(ref, join([0, 1, 0x12], way === 2 ? [8, 0x12] : [4, 0x11], [way << 6 | group, sub, 0], way === 2 ? join([0, 0], u16(error)) : []), data, 7);
const KIND = { X: 1, B: 2, W: 4, I: 5, D: 6, L: 7, R: 8 }, SIZE = { X: 3, B: 4, W: 4, I: 5, D: 4, L: 5, R: 7 }, AREA = { DB: 0x84, M: 0x83, Q: 0x82, I: 0x81 };
// A place is [area, block, kind, byte, bit, count].
export const item = ([area, db, kind, byte, bit = 0, count = 1]) => { const at = byte * 8 + bit; return join([0x12, 10, 0x10, KIND[kind]], u16(count, db), [AREA[area], at >> 16 & 255, at >> 8 & 255, at & 255]); };
export const part = (kind, bytes, last = true, code = 0) => join([code, SIZE[kind]], u16(kind === 'X' ? 1 : [3, 4, 5].includes(SIZE[kind]) ? bytes.length * 8 : bytes.length), bytes, !last && bytes.length % 2 ? [0] : []);
export const write = (ref, list) => ask(ref, join([5, list.length], ...list.map(([place]) => item(place))), join(...list.map(([place, bytes], i) => part(place[2], bytes, i === list.length - 1))));
export const read = (ref, list) => ask(ref, join([4, list.length], ...list.map(item)));
export const values = (ref, list) => reply(ref, [4, list.length], join(...list.map(([kind, bytes], i) => part(kind, bytes, i === list.length - 1, 0xff))));
export const service = (ref, name, args = []) => ask(ref, join([0x28, 0, 0, 0, 0, 0, 0, 0xfd], u16(args.length), args, [name.length], Buffer.from(name)));
export const stop = ref => ask(ref, join([0x29, 0, 0, 0, 0, 0, 9], Buffer.from('P_PROGRAM')));
export const download = (ref, name) => ask(ref, join([0x1a, 0, 1, 0, 0, 0, 0, 0, name.length], Buffer.from(name)));

// Half an hour with one panel and one controller. A computer that had not given a command before stops the controller after 25 minutes.
export const HALT = BEGIN + 1500;
export function syntheticSiemens(more = () => {}) {
  const n = network(), panel = n.connect(BEGIN, '10.20.0.2', '10.20.0.11', 102), talk = (t, c, m, r) => { n.send(t, c, frame(m)); if (r) n.answer(t + 0.01, c, frame(r)); };
  for (let s = 1; s < 1800; s++) {
    const t = BEGIN + s, run = s < 1501;
    talk(t, panel, read(s, [['DB', 1, 'B', 0, 0, 6]]), values(s, [['B', [run ? 1 : 0, 0, 0, 90, 0, 40 + s % 7]]]));
    if (s % 30 === 0) talk(t + 0.1, panel, write(s, [[['DB', 1, 'W', 2], [0, 90 + s / 30 % 5]]]), reply(s, [5, 1], [0xff]));
  }
  const other = n.connect(HALT - 2, '10.20.0.77', '10.20.0.11', 102);
  talk(HALT, other, stop(1), reply(1, [0x29]));
  more(n, panel, other, talk);
  return n.bytes();
}
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) process.stdout.write(syntheticSiemens());
