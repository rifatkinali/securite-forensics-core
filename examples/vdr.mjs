// The synthetic event in the layout of a FURUNO voyage data recorder with one file per stream. Not from a real recorder.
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
