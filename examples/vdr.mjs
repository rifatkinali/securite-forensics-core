// The synthetic event in the two layouts of a FURUNO voyage data recorder, with one file per stream and in packed blocks. Not from a real recorder.
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { textDigest } from '../tools/vdr.mjs';
import { syntheticEvent } from './event.mjs';

const PORTS = { GPS1: ['c9', 0x41, 'GPS 1'], GPS2: ['c9', 0x42, 'GPS 2'], GYRO1: ['c9', 0x43, 'Gyro 1'], GYRO2: ['c9', 0x44, 'Gyro 2'], ECDIS: ['d9', 5, 'ECDIS & more'] };
export const LABELS = { GPS1: 'GPS_1.c9-41', GPS2: 'GPS_2.c9-42', GYRO1: 'Gyro_1.c9-43', GYRO2: 'Gyro_2.c9-44', ECDIS: 'ECDIS_more.d9-5' };

// `shift` moves the event in time, `dayFirst` sets the order of the date.
export function syntheticVdr({ shift = 0, dayFirst = true } = {}) {
  const text = new TextDecoder().decode(syntheticEvent().bytes).split('\n'), blocks = new Map(), files = new Map(), pad = (n, size) => String(n).padStart(size, '0');
  let number = 0;
  for (const line of text) {
    const m = /^(\S+) (\w+): (.*)$/.exec(line), t = new Date(Date.parse(m[1]) + shift), start = Math.floor(t / 15000) * 15, [group, port] = PORTS[m[2]];
    const [date, time] = t.toISOString().slice(0, -1).split('T'), [y, mo, d] = date.split('-');
    if (!blocks.has(start)) blocks.set(start, []);
    blocks.get(start).push(`001/${mo}/${d}/${time.replace(/[:.]/g, '/')}/${pad(++number, 6)}:<${group},10${pad(port.toString(16), 4)},1>:10:0:0:0|${dayFirst ? `${d}/${mo}` : `${mo}/${d}`}/${y} ${time} ${m[3]}\n`);
  }
  const add = (name, content) => files.set(name, new Uint8Array(Buffer.from(content, 'latin1')));
  const channels = group => Object.values(PORTS).filter(p => p[0] === group).map(([, port, name]) => `<channel id="${port & 63}" validity="true"><parameter id="4" name="Data Name" value="${name.replace('&', '&amp;')}"/></channel>`).join('\n');
  const starts = [...blocks.keys()];
  starts.forEach((start, i) => {
    add(`serial.1.${pad(i + 1, 9)}`, blocks.get(start).join(''));
    add(`configure.1.${pad(i + 1, 9)}`, `<config><category id="Serial">${channels('c9')}</category><category id="Sensor">${channels('d9')}</category></config>`);
    add(`audio0.1.${pad(i + 1, 9)}`, 'not read');
  });
  add('Track.txt', starts.map((s, i) => `${pad(i + 1, 9)},1,${s}\r\n`).join(''));
  add('TrackInfo.txt', `1,${starts[0]},${starts.at(-1) + 15}\r\n`);
  seal(files);
  return files;
}
// The list of digests and the check file over the list.
export function seal(files) {
  const md5 = name => Buffer.from(textDigest(files.get(name)), 'hex');
  files.set('VdrCheckList.dat', new Uint8Array(Buffer.concat([...files.keys()].filter(n => /\.\d+$/.test(n)).map(n => Buffer.concat([Buffer.from(n.padEnd(48, '\0')), md5(n)])))));
  files.set('VdrCheckFile.dat', new Uint8Array(Buffer.concat(['Track.txt', 'TrackInfo.txt', 'VdrCheckList.dat'].map(md5))));
}

// A tar archive, packed with gzip. `members` are pairs of a name and its bytes.
export function pack(members) {
  const parts = [];
  for (const [name, bytes] of members) {
    const head = Buffer.alloc(512), put = (text, at) => head.write(text, at, 'latin1');
    put(name, 0); put('0000644\0', 100); put('0000000\0', 108); put('0000000\0', 116); put(bytes.length.toString(8).padStart(11, '0') + '\0', 124); put('00000000000\0', 136); put(' '.repeat(8), 148); put('0', 156); put('ustar  \0', 257);
    put(head.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0') + '\0 ', 148);
    parts.push(head, bytes, Buffer.alloc((512 - bytes.length % 512) % 512));
  }
  return new Uint8Array(gzipSync(Buffer.concat([...parts, Buffer.alloc(1024)])));
}
// The layout of the VR-7000. Every block holds its messages, settings and sound, and an input carries its own number.
export const BLOCK_LABELS = Object.fromEntries(Object.entries(LABELS).map(([k, v]) => [k, v.replace('c9-4', 'c9-')]));
export function syntheticBlocks({ first = 5000, ending = '', ...options } = {}) {
  const single = syntheticVdr(options), files = new Map(), track = Buffer.from(single.get('Track.txt')).toString();
  for (const [, id, start] of track.matchAll(/^(\d+),1,(\d+)\r$/gm)) {
    const n = first + Number(id) - 1, own = Buffer.from(Buffer.from(single.get('serial.1.' + id)).toString('latin1').replace(/<c9,10004/g, '<c9,10000'), 'latin1');
    files.set(`block.1.${n}${ending}`, pack([[`configure.${n}`, single.get('configure.1.' + id)], [`audio0.${n}`, Buffer.from('not read')], [`serial.${n}`, own]]));
    files.set('Track.txt', Buffer.concat([files.get('Track.txt') ?? Buffer.alloc(0), Buffer.from(`${n},1,${start}\n`)]));
  }
  files.set('TrackInfo.txt', single.get('TrackInfo.txt'));
  files.set('viewerConfig.dat', Buffer.from('not read\r\n'));
  sealBlocks(files);
  return files;
}
// The list and the check file hold the digests of all bytes here.
export function sealBlocks(files) {
  const md5 = name => createHash('md5').update(files.get(name)).digest();
  files.set('VdrCheckList.dat', Buffer.concat([...files.keys()].filter(n => n.startsWith('block.')).flatMap(n => [Buffer.from(n.replace('.gz', '').padEnd(48, '\0')), md5(n)])));
  files.set('VdrCheckFile.dat', Buffer.concat(['Track.txt', 'TrackInfo.txt', 'VdrCheckList.dat', 'viewerConfig.dat'].map(md5)));
}

// The same event in the files of JRC and Danelec. The layouts follow the notes in docs/IMPORT.md#jrc-and-danelec.
const INPUTS = { GPS1: 3, GPS2: 4, GYRO1: 5, GYRO2: 770, ECDIS: 12 };
// [time in ms, input, message] of every line. `log` is the prepared log that the import must give.
const eventLines = shift => new TextDecoder().decode(syntheticEvent().bytes).split('\n').map(line => { const m = /^(\S+) (\w+): (.*)$/.exec(line); return [Date.parse(m[1]) + shift, m[2], m[3]]; });
export const rawLog = ({ shift = 0, step = 1, label = l => INPUTS[l] } = {}) => eventLines(shift).map(([t, l, s]) => `${new Date(Math.floor(t / step) * step).toISOString()} Port.${label(l)}: ${s}\n`).join('');
const digits = t => new Date(t).toISOString().replace(/\D/g, ''), bytesOf = s => Buffer.from(s, 'latin1');
const number = (n, size, big) => { const b = Buffer.alloc(size); if (big) b.writeUIntBE(n, 0, size); else b.writeUIntLE(n, 0, size); return b; };
function byMinute(shift, minutes = 1) {
  const groups = new Map();
  for (const x of eventLines(shift)) { const key = Math.floor(x[0] / 60000 / minutes) * 60000 * minutes; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(x); }
  return groups;
}
export const jrcSteps = (second, part, input, message) => Buffer.concat([Buffer.from([255, 255, second, part]), number(input, 2, true), bytesOf(message + '\r\n')]);
export const jrcStamped = (t, input, message) => Buffer.concat([Buffer.from([255, 255, 1, 0]), number(message.length + 2, 4, true), bytesOf(digits(t).slice(0, 16)), number(input, 2, true), Buffer.alloc(6), bytesOf(message + '\r\n\0\0\r\n')]);
export const jrcBox = (t, records) => { const body = Buffer.concat(records); return Buffer.concat([bytesOf('VoyageDtRec ' + digits(t).slice(0, 16)), Buffer.from([1, 0, 0, 0]), number(body.length, 4, true), Buffer.alloc(6), bytesOf('\r\n'), body, bytesOf('\0\0\r\n')]); };
// The folder is the hour, the name of the file the minute.
export function syntheticJrc({ stamped = false, shift = 0 } = {}) {
  const files = new Map();
  for (const [start, lines] of byMinute(shift)) {
    const d = digits(start), name = `Log/${d.slice(0, 10)}00/L${stamped ? '_' : '0'}${d.slice(10, 12)}0000.log`;
    files.set(name, stamped ? jrcBox(start, lines.map(([t, l, s]) => jrcStamped(t, INPUTS[l], s))) : Buffer.concat(lines.map(([t, l, s]) => jrcSteps(Math.floor(t / 1000) % 60, t % 1000 / 5, INPUTS[l], s))));
  }
  files.set('Audio/202601010200/A1000000.dat', bytesOf('not read'));
  return files;
}
// Files of five minutes with the time before the messages, in milliseconds after some binary bytes or in whole seconds.
export function syntheticClocked({ seconds = false, shift = 0 } = {}) {
  const files = new Map();
  let n = 98;
  for (const [start, lines] of byMinute(shift, 5)) {
    const d = digits(start), text = lines.map(([t, l, s]) => { const at = new Date(t).toISOString().slice(0, -1).replace('T', ' '), port = String(INPUTS[l]).padStart(2, '0'); return seconds ? `\r\nTIME:${at.slice(0, -4)} UTC\r\nCOM${port}:${s}\r\n` : `\r\nRecv Data!\x12\0\x05\x80\r\x7f\r\nTime : ${at}\r\nCH${port}:${s}\r\n`; }).join('');
    files.set(`${d.slice(0, 8)}/${d.slice(8, 10)}/${seconds ? 'Data' : 'DD'}/${d.slice(2, 8)},${d.slice(8, 14)},DD,${++n}.dat`, bytesOf(text));
  }
  return files;
}
const crc = b => { let c = -1; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? c >>> 1 ^ 0xedb88320 : c >>> 1; } return ~c >>> 0; };
const words = (...list) => Buffer.concat(list.map(n => number(n, 4)));
export const veeSum = b => { b.writeUInt32LE(crc(Buffer.concat([b.subarray(0, 8), b.subarray(12)])), 8); return b; };
// One period. `records` are [input, tenths of a second, text] for the serial inputs, `net` the same for the network.
export function veePeriod(t, records, { directory = false, net = [] } = {}) {
  const M = 0x4afc0000, body = Buffer.concat(records.map(([port, ds, s]) => Buffer.concat([Buffer.from([port, s.length + 4]), number(ds, 2), bytesOf(s)]))), head = Buffer.alloc(directory ? 512 : 1028);
  words(M + 0x4df0, M + 0x3000).copy(head);
  words(Math.floor(t / 1000), t % 1000 * 1000).copy(head, 24);
  const serial = Buffer.concat([words(M + 0x016f, 0, 0, body.length, 0, records.length), body]);
  // Beside the messages stands a false mark, as a picture can hold one by chance.
  if (!directory) return Buffer.concat([head, words(M + 0x016f, 0, 0, 40, 0, 2), Buffer.alloc(300, 7), serial, Buffer.alloc(200)]);
  const own = Buffer.concat(net.map(([port, ds, s]) => Buffer.concat([Buffer.from([port, ds]), number(s.length + 4, 2), bytesOf(s)])));
  const parts = [[80, 0x31, 476, bytesOf('picture ')], [128, 0x33, 488, serial], [92, 0x32, 492, Buffer.alloc(24)], [140, 0x35, 492, Buffer.alloc(24)], [104, 0x34, 36, Buffer.alloc(24)], [116, 0x36, 36, Buffer.alloc(24)],
    [152, 0x37, 488, Buffer.concat([words(M + 0x01bf, 0, 0, own.length + 16, 1, 1, 0, 16 << 16, own.length, net.length), own])], [432, 0x38, 488, Buffer.alloc(24)]], blocks = [];
  let at = 512;
  for (const [place, id, inner, content] of parts) {
    const used = inner + content.length + 8, block = Buffer.alloc(Math.ceil(used / 512) * 512);
    words(0x4afb0000 + id * 256, 0, 0, used).copy(block);
    content.copy(block, inner);
    veeSum(block.subarray(0, used));
    words(block.length, at / 512, block.length / 512).copy(head, place);
    blocks.push(block);
    at += block.length;
  }
  words(at, 0x300).copy(head, 16);
  words(M + 0x3001).copy(head, 508);
  return Buffer.concat([veeSum(head), ...blocks]);
}
// `cut` divides long messages into records, also from one period to the next. The ECDIS stands on the network if there is a directory.
export function syntheticVee({ directory = false, shift = 0, cut = true } = {}) {
  const periods = new Map(), rest = new Map();
  for (const [t, l, s] of eventLines(shift)) { const start = Math.floor(t / 15000) * 15000; if (!periods.has(start)) periods.set(start, []); periods.get(start).push([l, Math.floor((t - start) / 100), s + '\r\n']); }
  const made = [...periods].map(([start, lines], k) => {
    const net = directory ? lines.filter(x => x[0] === 'ECDIS').map(([, ds, s]) => [200, ds, s]) : [], records = [];
    for (const [l, ds, s] of lines) {
      if (directory && l === 'ECDIS') continue;
      const port = INPUTS[l] & 255, whole = (rest.get(l) ?? '') + s;
      rest.delete(l);
      if (!cut || whole.length < 30) records.push([port, ds, whole]); else records.push([port, ds, whole.slice(0, 20)], [port, ds, whole.slice(20)]);
    }
    // The next message of the first gyro begins at the end of this period.
    const later = cut && [...periods.values()][k + 1]?.find(x => x[0] === 'GYRO1');
    if (later) { records.push([INPUTS.GYRO1, 149, later[2].slice(0, 9)]); later[2] = later[2].slice(9); }
    return veePeriod(start, records, { directory, net });
  });
  return Buffer.concat([Buffer.alloc(512, 1), ...made, Buffer.alloc(5000)]);
}
export const veeInput = directory => l => (directory && l === 'ECDIS' ? 'net-200' : INPUTS[l] & 255);
