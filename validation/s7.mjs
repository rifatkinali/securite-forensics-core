// Used by s7.py. Writes a synthetic capture with S7 messages of many kinds: node s7.mjs --make FILE
// Or prints what the tool reads in a capture: node s7.mjs CAPTURE [MOMENT in nanoseconds]...
import { writeFileSync } from 'node:fs';
import { BEGIN, network } from '../examples/control.mjs';
import { ask, download, extra, frame, reply, service, stop, write } from '../examples/siemens.mjs';
import { inspectNetwork } from '../tools/network.mjs';

const [first, ...rest] = process.argv.slice(2);
if (first === '--make') {
  const n = network(), c = n.connect(BEGIN, '10.0.0.1', '10.0.0.2', 102);
  let seed = 7, ref = 0;
  const random = k => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % k; };
  const say = (m, r) => { ref++; const t = BEGIN + ref * 0.5; n.send(t, c, frame(m(ref))); n.answer(t + 0.01, c, frame(r(ref))); };
  const width = { X: 1, B: 1, W: 2, I: 2, D: 4, L: 4, R: 4 };
  for (let i = 0; i < 3000; i++) {
    const kind = random(20);
    if (kind === 0) say(stop, k => reply(k, [0x29], [], random(2) ? [0, 0] : [0x84, 2]));
    else if (kind === 1) { const name = ['P_PROGRAM', '_INSE', '_DELE', '_MODU', '_GARB'][random(5)]; say(k => service(k, name, name === '_INSE' || name === '_DELE' ? Buffer.concat([Buffer.from([1, 0]), Buffer.from('0A00007P')]) : []), k => reply(k, [0x28])); }
    else if (kind === 2) say(k => download(k, '_0800001P'), k => reply(k, [0x1a]));
    else if (kind === 3) { const [group, sub] = [[7, 1], [7, 2], [4, 1], [1, 2], [1, 9], [1, 12]][random(6)]; say(k => extra(k, 1, group, sub), k => extra(k, 2, group, sub)); }
    else if (kind === 4) say(k => ask(k, [0xf0, 0, 0, 1, 0, 1, 1, 0xe0]), k => reply(k, [0xf0, 0, 0, 1, 0, 1, 0, 0xf0]));
    else {
      const list = Array.from({ length: 1 + random(4) }, () => {
        const area = ['DB', 'M', 'Q', 'I'][random(4)], type = 'XBWIDLR'[random(7)], count = type === 'X' ? 1 : 1 + random(3);
        return [[area, area === 'DB' ? 1 + random(300) : 0, type, random(2000), type === 'X' ? random(8) : 0, count], type === 'X' ? [random(2)] : type === 'R' ? Array.from({ length: count }, () => { const v = new DataView(new ArrayBuffer(4)); v.setFloat32(0, random(100000) / 8 - 5000); return [0, 1, 2, 3].map(k => v.getUint8(k)); }).flat() : Array.from({ length: count * width[type] }, () => random(256))];
      });
      say(k => write(k, list), k => reply(k, [5, list.length], list.map(() => (random(10) ? 0xff : 0x0a))));
    }
  }
  writeFileSync(rest[0], n.bytes());
} else {
  const [d, ...moments] = [null, ...rest.map(BigInt)].map(at => inspectNetwork([first], { at }));
  const brief = c => ({ client: c.client, server: c.server, code: c.code, name: c.name ?? null, part: c.part ?? null, type: c.s7?.kind ?? null, count: c.count, times: c.times, done: c.done, refused: c.refused, packet: c.first.packet, signs: c.signs, runs: c.runs.map(r => [r.first.packet, r.value]) });
  console.log(JSON.stringify({ sha256: d.files[0].sha256, packets: d.packets, reading: d.reading, notes: d.notes, others: d.others, contacts: d.contacts.map(x => [x.client, x.server, x.messages]), commands: d.commands.map(brief),
    moments: moments.map(m => ({ reading: m.reading, commands: m.commands.filter(c => c.start <= m.moment.t).map(brief) })) }));
}
