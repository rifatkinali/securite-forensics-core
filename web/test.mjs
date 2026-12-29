// Check the page on synthetic files. Its engine runs here as in the browser and must agree with the tools on real files.
// Usage: node web/test.mjs     or     node web/test.mjs --compare FILE...   (writes to a temporary folder only)
import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { gunzipSync } from 'node:zlib';
import { basename, dirname, join } from 'node:path';
import vm from 'node:vm';
import { capture, msg } from '../core/tests/support.mjs';
import { importCaptures } from '../tools/capture.mjs';
import { importLogs } from '../tools/import.mjs';
import { inspectNetwork } from '../tools/network.mjs';
import { renderNetwork } from '../tools/network-page.mjs';
import { inspect } from '../tools/report.mjs';
import { readShip } from '../tools/ship.mjs';
import { combine } from '../tools/timeline.mjs';
import { render } from '../tools/report-page.mjs';
import { NEEDED, importVdr } from '../tools/vdr.mjs';
import { ACCIDENT, syntheticAccident } from '../examples/accident.mjs';
import { SHIP, STOP, network, syntheticBridge, syntheticNetwork } from '../examples/control.mjs';
import { syntheticEvent } from '../examples/event.mjs';
import { syntheticBlocks, syntheticClocked, syntheticJrc, syntheticVdr, syntheticVee } from '../examples/vdr.mjs';
import { engine, page } from './build.mjs';
import { recognise } from './engine.mjs';
import { createHash as shimHash } from './shim.mjs';

// The engine sees only what a background script of a browser offers.
const answers = [], self = { postMessage: m => answers.push(m) };
vm.runInNewContext(engine(), { self, crypto: webcrypto, TextDecoder, TextEncoder, Uint8Array });
async function call(message) {
  await self.onmessage({ data: { id: 1, ...message } });
  const { result, error } = answers.pop();
  if (error !== undefined) throw Error(error);
  return result;
}
// A small stand-in for the browser, so that the script of the page runs here with its own engine. It draws nothing.
function browser() {
  const listeners = {}, ids = new Map(), replies = [], inner = { postMessage: m => replies.push(m) }, source = page();
  class Element {
    constructor(tag) { Object.assign(this, { tag, hidden: false, children: [], textContent: '', text: '', style: {}, classList: { toggle() {} } }); }
    get options() { return this.children; }
    get value() { return this.tag === 'select' ? this.children[this.at ?? 0]?.value ?? '' : this.text; }
    set value(v) { if (this.tag === 'select') this.at = this.children.findIndex(o => o.value === String(v)); else this.text = String(v); }
    append(...list) { this.children.push(...list); }
    replaceChildren(...list) { this.children = list; this.at = 0; }
    setAttribute() {}
    click() {}
    querySelectorAll(tag) { return this.children.flatMap(c => [...(c.tag === tag ? [c] : []), ...c.querySelectorAll(tag)]); }
  }
  for (const [, tag, id] of source.matchAll(/<(\w+)[^>]*? id="([\w-]+)"/g)) ids.set(id, new Element(tag));
  const $ = id => ids.get(id);
  vm.runInNewContext(engine(), { self: inner, crypto: webcrypto, TextDecoder, TextEncoder, Uint8Array });
  class Worker { async postMessage(data) { await inner.onmessage({ data }); this.onmessage({ data: replies.splice(replies.findIndex(m => m.id === data.id), 1)[0] }); } }
  class Option extends Element { constructor(text, value) { super('option'); this.text = String(value); this.label = text; } }
  let saved = '';
  const screen = { document: { getElementById: $, createElement: tag => new Element(tag) }, Worker, Option, Blob: class { constructor([text]) { saved = text; } },
    URL: { createObjectURL: () => '', revokeObjectURL() {} }, setTimeout() {}, Uint8Array, innerWidth: 1000, scrollY: 0, scrollTo(x, y) { screen.scrollY = y; }, addEventListener: (type, f) => { listeners[type] = f; } };
  vm.runInNewContext(source.slice(source.lastIndexOf('<script>') + 8, source.lastIndexOf('</script>')), screen);
  const settle = async () => { const end = Date.now() + 60000; do await new Promise(yes => setTimeout(yes, 20)); while (!$('busy').hidden && Date.now() < end); assert.ok($('busy').hidden, 'The page does not finish.'); };
  const file = f => Object.defineProperties(new File([f.bytes], f.name), { webkitRelativePath: { value: f.path ?? '' }, ...(f.size && { size: { value: f.size } }) });
  return { $, report: () => $('view').srcdoc, data: () => { $('data').onclick(); return saved; }, labels: () => $('names').querySelectorAll('input').map(i => i.value),
    choose: async files => { $('file').onchange({ target: { files: files.map(file) } }); await settle(); },
    list: async f => { await $('shipfile').onchange({ target: { files: [file(f)] } }); await settle(); },
    drop: async entries => { listeners.drop({ type: 'drop', preventDefault() {}, dataTransfer: { files: [], items: entries.map(e => ({ webkitGetAsEntry: () => e })) } }); await settle(); },
    place: to => { if (to !== undefined) screen.scrollY = to; return screen.scrollY; }, turn: width => { screen.innerWidth = width; listeners.resize?.(); },
    press: async (id, event) => { $(id)[event]({ preventDefault() {}, target: $(id) }); await settle(); } };
}
// A PCAPNG capture with two interfaces from 1 January 2026. Rows are [seconds, interface].
function twoFaces(rows) {
  const block = (type, body) => { const n = body.length + 12, b = Buffer.alloc(n); b.writeUInt32LE(type, 0); b.writeUInt32LE(n, 4); body.copy(b, 8); b.writeUInt32LE(n, n - 4); return b; };
  const section = Buffer.alloc(16, 255), face = Buffer.alloc(8), eth = Buffer.from(capture([1, 0, 1000, msg('HEHDT,50.0,T')])).subarray(40);
  section.writeUInt32LE(0x1a2b3c4d, 0); section.writeUInt16LE(1, 4); section.writeUInt16LE(0, 6);
  face.writeUInt16LE(1, 0);
  return new Uint8Array(Buffer.concat([block(0x0a0d0d0a, section), block(1, face), block(1, face), ...rows.map(([s, i]) => {
    const h = Buffer.alloc(20), t = BigInt(Date.UTC(2026, 0, 1) / 1000 + s) * 1000000n;
    h.writeUInt32LE(i, 0); h.writeUInt32LE(Number(t >> 32n), 4); h.writeUInt32LE(Number(t & 0xffffffffn), 8); h.writeUInt32LE(eth.length, 12); h.writeUInt32LE(eth.length, 16);
    return block(6, Buffer.concat([h, eth, Buffer.alloc((4 - eth.length % 4) % 4)]));
  })]));
}
const same = (a, b) => assert.equal(JSON.stringify(a), JSON.stringify(b));
const root = mkdtempSync(join(tmpdir(), 'securite-web-'));
let folders = 0;

// The bytes that a place counts in. In a packed block these are the messages inside it, which stand at the end of the synthetic ones.
const messages = f => {
  if (!f.name.startsWith('block.')) return Buffer.from(f.bytes);
  const tar = gunzipSync(f.bytes), at = tar.indexOf('serial.' + f.name.split('.')[2] + '\0');
  return tar.subarray(at + 512);
};
const fileOf = (f, name) => f.name === name || (f.path ?? '').endsWith('/' + name);
// Every report of the page against the tools. Places must lead to the lines and packets of the chosen files.
async function compare(files, options, prepare) {
  const output = join(root, 'out' + ++folders), { parts } = await call({ step: 'start', files, options });
  const made = prepare(output);
  same(parts, (made.parts ?? made.blocks).map(p => p.name));
  let places = 0;
  for (const [index, name] of parts.entries()) {
    // Once with the whole recording and once with the minutes around its middle.
    const plain = JSON.parse((await call({ step: 'report', index })).data), ms = (BigInt(plain.start) + BigInt(plain.end)) / 2000000000n * 1000n, moment = new Date(Number(ms)).toISOString().slice(0, 19) + 'Z';
    const input = [{ name, bytes: readFileSync(join(output, name)) }], at = ms * 1000000n < BigInt(plain.start) ? null : ms * 1000000n;
    const { page: shown, data: text } = await call({ step: 'report', index, moment: at === null ? null : moment }), data = JSON.parse(text), direct = await inspect(input, { at });
    // A remark on the parts beside this time is only there with a time.
    same({ ...plain, moment: 0 }, { ...data, moment: 0, ...(data.notes && { notes: data.notes.filter(n => !/They are not in this report\.$/.test(n)) }) });
    for (const key of ['start', 'end', 'groups', 'weak', 'unread']) same(data[key], direct[key]);
    const bare = x => JSON.stringify(x, (k, v) => (['before', 'after', 'at', 'left', 'right', 'ref'].includes(k) && v && typeof v === 'object' || k === 'first' && v?.line !== undefined ? undefined : v));
    for (const key of ['series', 'silences', 'pairs', 'rejected', 'changes', 'moment']) assert.equal(bare(data[key]), bare(direct[key]));
    const lines = readFileSync(join(output, name), 'latin1').split('\n');
    const check = (place, ref) => {
      if (!ref) return assert.equal(place, null);
      const sentence = lines[ref.line - 1].slice(lines[ref.line - 1].indexOf(': ') + 2), original = files.find(f => fileOf(f, data.files[place.file - 1].name));
      assert.ok(messages(original).toString('latin1', place.byte, place.byte + sentence.length + 120).includes(sentence));
      places++;
    };
    for (const [i, s] of data.silences.entries()) { check(s.before, direct.silences[i].before); check(s.after, direct.silences[i].after); }
    for (const [i, p] of data.pairs.entries()) if (p.at) { check(p.at.left, direct.pairs[i].at.left); check(p.at.right, direct.pairs[i].at.right); }
    for (const [i, s] of data.time.senders.entries()) for (const [k, j] of s.jumps.entries()) for (const side of ['before', 'after']) check(j[side].ref, direct.time.senders[i].jumps[k][side].ref);
    for (const [i, c] of data.changes.list.entries()) for (const side of ['from', 'to', 'answer']) if (c[side]?.ref) check(c[side].ref, direct.changes.list[i][side].ref);
    for (const [i, q] of data.changes.quantities.entries()) for (const side of ['first', 'last']) check(q[side].ref, direct.changes.quantities[i][side].ref);
    for (const [i, s] of (data.moment?.state ?? []).entries()) check(s.ref, direct.moment.state[i].ref);
    for (const f of data.files) assert.equal(f.sha256, createHash('sha256').update(files.find(x => fileOf(x, f.name)).bytes).digest('hex'));
    assert.equal(shown, render(data));
  }
  return `${parts.length} reports equal, ${places} places found in the original files`;
}
const store = (folder, files) => files.map(f => {
  mkdirSync(join(root, folder), { recursive: true });
  writeFileSync(join(root, folder, f.name), f.bytes);
  return join(root, folder, f.name);
});
// The files of a recorder keep their folders, because these can hold the date.
const inFolders = (folder, files) => { for (const f of files) { const path = join(root, folder, f.path ?? f.name); mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, f.bytes); } return join(root, folder); };
const logger = (files, labels, zone) => compare(files, { labels, zone }, output => importLogs({
  output, zone, sources: [...new Set(labels)].map((label, i) => {
    store(`in${folders}-${i}`, files.filter((_, k) => labels[k] === label));
    return { label, path: join(root, `in${folders}-${i}`) };
  })
}));
const captures = (files, joined) => compare(files, { join: joined }, output => importCaptures({ output, files: store('in' + folders, files), text: true, join: joined }));
const recorder = files => compare(files, {}, output => importVdr({ output, folder: inFolders('in' + folders, files) }));

try {
  if (process.argv[2] === '--compare') {
    const files = process.argv.slice(3).map(path => ({ name: basename(path), bytes: new Uint8Array(readFileSync(path)) }));
    const { ask, zone, join: several, parts } = await call({ step: 'start', files }), prepared = recognise(files[0]).kind === 'prepared';
    if (prepared) for (const index of parts.keys())
      assert.equal((await call({ step: 'report', index })).data, JSON.stringify(await inspect([files.find(f => f.name === parts[index])]), null, 1));
    console.log(prepared ? `${parts.length} reports equal` : files.some(f => f.name === 'Track.txt') ? await recorder(files) : ask ? await logger(files, ask.map(a => a.label), zone ? '+00:00' : null) : await captures(files, false));
    if (several) console.log('Joined: ' + await captures(files, true));
  } else {
    for (const name of ['sha256', 'md5']) for (const n of [0, 1, 55, 56, 63, 64, 65, 1000]) {
      const bytes = Uint8Array.from({ length: n }, (_, i) => i * 7), hash = shimHash(name);
      for (let i = 0; i < n; i += 37) hash.update(bytes.subarray(i, i + 37));
      assert.equal(hash.digest(), createHash(name).update(bytes).digest('hex'));
    }
    const text = rows => new TextEncoder().encode(rows.join('\r\n') + '\r\n'), two = n => String(n).padStart(2, '0');
    const row = (s, late, v) => `07/18/2023,00:${two(Math.floor(s / 60))}:${two(s % 60)}.${late},${msg(`HEHDT,${v.toFixed(1)},T`)}`;
    const value = s => 100 + s % 40 / 10, numbers = Array.from({ length: 120 }, (_, i) => i);
    const first = { name: 'GYRO-1_20230718-000000.Raw', bytes: text(numbers.map(s => row(s, 100, value(s)))) };
    const second = { name: 'GYRO-1_20230718-000200.Raw', bytes: text(numbers.map(s => row(s + 150, 100, value(s)))) };
    const other = { name: '2023-07-18 bridge.txt', bytes: text(['no time here', ...numbers.map(s => row(s, 300, value(s) + 0.2)), `07/18/2023,00:02:30.500,${msg('GPZDA,1,2,3')}`]) };

    // Logger files: the page asks for the devices and the clock.
    let result = await call({ step: 'start', files: [first, second, other] });
    same(result, { ask: [{ name: first.name, label: 'GYRO-1' }, { name: second.name, label: 'GYRO-1' }, { name: other.name, label: 'bridge' }], zone: true, dates: null });
    assert.match(await logger([second, other, first], ['GYRO-1', 'B', 'GYRO-1'], '+03:00'), /^1 reports equal, 9 places/);   // the pause of the whole recording has no place
    await call({ step: 'start', files: [first, other], options: { labels: ['A', 'B'], zone: '+00:00' } });
    result = await call({ step: 'report', index: 0 });
    assert.match(result.page, /Other message types, only counted: GPZDA 1\./);
    assert.match(result.page, /1 lines set aside: No supported time prefix/);
    assert.match(result.page, /Recording 2: <b>2023-07-18 bridge\.txt/);

    // With T and a comma but no Z, ask for the clock offset and import whole seconds.
    const local = { name: 'gyro.log', bytes: text(numbers.slice(0, 60).map(s => `2023-07-18T00:00:${two(s)}, ${msg(`HEHDT,${value(s)},T`)}`)) };
    same(await call({ step: 'start', files: [local] }), { ask: [{ name: local.name, label: 'gyro' }], zone: true, dates: null });
    assert.match(await logger([local], ['gyro'], '+03:00'), /^1 reports equal/);
    const damaged = { name: 'broken.log', bytes: text(['2023-07-18T00:00:00, $HEHDT,1\0.4,T*00', `2023-07-18T00:00:01, ${msg('HEHDT,12.0,T')}`]) };
    await call({ step: 'start', files: [damaged], options: { labels: ['gyro'], zone: '+00:00' } });
    assert.match((await call({ step: 'report', index: 0 })).page, /1 lines set aside: NUL byte in sentence/);

    // The text of a recorder with several channels in each file. The number of the ship in the name does not become a label.
    const channels = [0, 60].map(from => ({ name: `230718,00${two(from / 60)}00,DD,0000000.txt`, bytes: text(numbers.slice(from, from + 60).flatMap(s => ['33', '02'].map((ch, i) => `2023/07/18 00:${two(Math.floor(s / 60))}:${two(s % 60)}.${i + 1}00,${ch},${msg(`HEHDT,${(value(s) + i / 5).toFixed(1)},T`)}`))) }));
    same(await call({ step: 'start', files: channels }), { ask: channels.map(f => ({ name: f.name, label: 'DD' })), zone: true, dates: null });
    assert.match(await logger(channels, ['DD', 'DD'], '+00:00'), /^1 reports equal/);

    // A date that can be read in two ways is asked for. A number above 12 in another file of the device answers it.
    const doubtful = { name: 'gyro.Raw', bytes: text(numbers.map(s => row(s, 100, value(s)).replace('07/18/', '02/11/'))) }, asked = [{ name: 'gyro.Raw', label: 'gyro' }];
    same(await call({ step: 'start', files: [doubtful] }), { ask: asked, zone: true, dates: '02/11/2023' });
    await assert.rejects(call({ step: 'start', files: [doubtful], options: { labels: ['A'], zone: '+00:00' } }), /can be read in two ways/);
    for (const [dates, day] of [['day', '2023-11-02'], ['month', '2023-02-11']]) {
      await call({ step: 'start', files: [doubtful], options: { labels: ['A'], zone: '+00:00', dates } });
      assert.match((await call({ step: 'report', index: 0 })).page, new RegExp(`from ${day}`));
    }

    // A file above 4 MiB is read in several steps.
    const filler = msg('GPTXT,' + 'x'.repeat(50000));
    const large = { name: 'large.Raw', bytes: text(numbers.flatMap(s => [row(s, 100, value(s)), `07/18/2023,00:${two(Math.floor(s / 60))}:${two(s % 60)}.200,${filler}`])) };
    assert.ok(large.bytes.length > 5e6);
    assert.match(await logger([large, other], ['L', 'B'], '+00:00'), /^1 reports equal/);

    // The recorder clock is set during the recording. The change leads to the lines of the chosen file.
    const set = numbers.concat(numbers.map(s => s + 120)).map(s => [s + (s < 120 ? 0 : 4), s]);
    const gps = { name: 'GPS.Raw', bytes: text(set.map(([t, s]) => `07/18/2023,00:${two(Math.floor(t / 60))}:${two(t % 60)}.300,${msg(`GPRMC,00${two(Math.floor(s / 60))}${two(s % 60)}.00,A,4000.000,N,02900.000,E,1.0,1.0,180723,,,A`)}`)) };
    assert.match(await logger([other, gps], ['B', 'GPS'], '+00:00'), /^1 reports equal/);
    await call({ step: 'start', files: [other, gps], options: { labels: ['B', 'GPS'], zone: '+00:00' } });
    assert.match((await call({ step: 'report', index: 0 })).page, /\+4\.00 s<.*file 2 line 120 → file 2 line 121/s);

    // One file for each device of the accident. The minutes around it lead to the lines of these files.
    const devices = new Map();
    for (const l of new TextDecoder().decode(syntheticAccident().bytes).split('\n')) { const [time, label] = l.split(' '); devices.set(label, [...(devices.get(label) ?? []), `${time} ${l.slice(time.length + label.length + 2)}`]); }
    const split = [...devices].map(([label, rows]) => ({ name: label.slice(0, -1) + '.txt', bytes: text(rows) }));
    assert.match(await logger(split, split.map(f => f.name.slice(0, -4)), null), /^1 reports equal/);
    await call({ step: 'start', files: split, options: { labels: split.map(f => f.name.slice(0, -4)) } });
    result = await call({ step: 'report', index: 0, moment: '2026-01-01T06:25:00+03:00' });
    assert.match(result.page, /At 03:25:00 the last messages gave a speed of 12\.4 kn/);
    assert.match(result.page, /The rudder followed after 1\.0 s<.*?STEERING\.txt line \d+ → STEERING\.txt line \d+/s);
    await assert.rejects(call({ step: 'report', index: 0, moment: '2026-01-02T06:25:00+03:00' }), /outside the recording/);
    await assert.rejects(call({ step: 'report', index: 0, moment: 'soon+00:00' }), /Write the time as/);
    assert.equal(ACCIDENT.start + ACCIDENT.aground * 1000, Date.parse('2026-01-01T03:25:00Z'));

    // Captures, prepared logs and the synthetic sample.
    const frames = numbers.map(i => [1700000000 + (i >> 1), i % 2 * 1e8, 1000 + i % 2, msg(`HEHDT,${value(i >> 1).toFixed(1)},T`)]);
    assert.match(await captures([{ name: 'a.pcap', bytes: new Uint8Array(capture(...frames)) }], false), /^1 reports equal/);
    // A capture of the control network gets the report of the network tool. One with both kinds of messages gets both reports.
    const plant = { name: 'plant.pcap', bytes: new Uint8Array(syntheticNetwork('stranger')) }, [path] = store('plant', [plant]), when = '2026-01-01T07:30:05+03:00';
    for (const [moment, at] of [[null, null], [when, BigInt(STOP + 5) * 1000000000n]]) {
      same(await call({ step: 'start', files: [plant] }), { parts: ['Network commands'], join: false });
      result = await call({ step: 'report', index: 0, moment });
      const direct = inspectNetwork([path], { at });
      assert.equal(result.page, renderNetwork(direct));
      same(JSON.parse(result.data), JSON.parse(JSON.stringify(direct)));
    }
    assert.match(result.page, /10\.10\.0\.77 had not appeared in the recording before/);
    await assert.rejects(call({ step: 'report', index: 0, moment: '2026-01-02T00:00:00Z' }), /outside the recording/);
    const event0 = syntheticEvent(), bridge = { name: 'bridge.pcap', bytes: new Uint8Array(capture(...frames)) };
    result = await call({ step: 'start', files: [bridge, plant] });
    assert.equal(result.parts.at(-1), 'Network commands');
    assert.match((await call({ step: 'report', index: 0 })).page, /HEHDT/);
    assert.match((await call({ step: 'report', index: result.parts.length - 1 })).page, /Commands on the ship network/);
    const plain0 = network(); plain0.send(STOP, plain0.connect(STOP - 1, '10.0.0.1', '10.0.0.2', 80), Buffer.from('x'));
    await assert.rejects(call({ step: 'start', files: [{ name: 'other.pcap', bytes: new Uint8Array(plain0.bytes()) }] }), /or control message was found/);
    same(await call({ step: 'sample', options: { network: true } }), { parts: ['synthetic-bridge.txt', 'Network commands'], join: false, open: 1, ship: SHIP });
    // A capture and a log of the bridge together, with the list of the ship. The page equals that of the tools.
    result = await call({ step: 'report', index: 1, moment: when, ship: SHIP });
    const log = syntheticBridge('stranger'), direct = inspectNetwork([path], { at: BigInt(STOP + 5) * 1000000000n, ship: readShip(SHIP) });
    direct.files[0].name = 'synthetic-network.pcap';
    direct.timeline = combine(direct, await inspect([log]));
    assert.equal(result.page, renderNetwork(direct));
    same(JSON.parse(result.data), JSON.parse(JSON.stringify(direct)));
    assert.match(result.template, /# computer, 10\.10\.0\.77, \?, \?/);
    assert.equal(result.logs, true);
    assert.match((await call({ step: 'report', index: 1, moment: when, clock: '7' })).page, /taken as 7 s ahead of the log/);
    await assert.rejects(call({ step: 'report', index: 1, ship: 'computer, x' }), /Line 1 of the list of the ship/);
    // Logger files of another recorder with the capture. The places lead to these files.
    const split2 = { name: 'GPS.txt', bytes: text(new TextDecoder().decode(log.bytes).split('\n').map(l => l.replace(/ [A-Z]+: /, ' '))) };
    same(await call({ step: 'start', files: [plant, split2] }), { ask: [{ name: 'GPS.txt', label: 'GPS' }], zone: false, dates: null });
    result = await call({ step: 'start', files: [plant, split2], options: { labels: ['GPS'] } });
    assert.equal(result.open, 1);
    result = await call({ step: 'report', index: 1, moment: when });
    const lines2 = new TextDecoder().decode(split2.bytes).split('\r\n'), row2 = JSON.parse(result.data).timeline.rows.find(r => r.kind === 'rpm'), [, n2] = row2.place.match(/line (\d+)$/);
    assert.match(lines2[n2 - 1], /ERRPM,S,1,0\.0/);
    // Navigation and control messages in captures of one computer use its clock. A log that holds nothing at that time is said so.
    result = await call({ step: 'start', files: [plant, { ...event0, name: 'event.txt' }] });
    assert.match((await call({ step: 'report', index: result.open, moment: when })).page, /The navigation log does not cover this time/);
    await call({ step: 'start', files: [bridge, plant] });
    assert.equal(JSON.parse((await call({ step: 'report', index: 1, moment: when })).data).timeline.clock.kind, 'same');
    // Of two logs the one that covers the time is used, also when its clock is not known. Each source counts its own parts.
    const hdt = (name, from) => ({ name, bytes: text(Array.from({ length: 900 }, (_, i) => `${new Date((from + i) * 1000).toISOString()} GYRO: ${msg('HEHDT,50.0,T')}`)) });
    await call({ step: 'start', files: [plant, hdt('a.log', STOP - 600), hdt('b.log', STOP + 90000)] });
    const { timeline } = JSON.parse((await call({ step: 'report', index: 2, moment: when })).data);
    assert.deepEqual([timeline.covered, timeline.files[0].name, timeline.clock.kind], [true, 'a.log', 'unknown']);
    result = await call({ step: 'start', files: [bridge, split2], options: { labels: ['GPS'] } });
    assert.equal(result.parts.length, 2);
    for (const index of [0, 1]) assert.doesNotMatch((await call({ step: 'report', index })).page, /covers part/);
    // A voyage data recorder and a capture together.
    result = await call({ step: 'start', files: [plant, ...[...syntheticVdr()].map(([name, bytes]) => ({ name, bytes }))] });
    assert.deepEqual([result.parts.length, result.open], [2, 1]);
    assert.match((await call({ step: 'report', index: 0 })).page, /list of digests/);
    await call({ step: 'start', files: [plant] });
    assert.equal(JSON.parse((await call({ step: 'report', index: 0 })).data).files[0].sha256, createHash('sha256').update(plant.bytes).digest('hex'));
    const event = syntheticEvent();
    same(await call({ step: 'start', files: [event, { name: 'x.index.tsv', bytes: text(['a']) }] }), { parts: [event.name] });
    result = await call({ step: 'report', index: 0 });
    same(JSON.parse(result.data), JSON.parse(JSON.stringify(await inspect([event]))));
    same(await call({ step: 'sample' }), { parts: [syntheticAccident().name] });
    assert.match((await call({ step: 'report', index: 0 })).page, /Rudder order/);

    // A folder of a voyage data recorder gives the report of the same event. The order of the files does not matter.
    const folder = [...syntheticVdr()].map(([name, bytes]) => ({ name, bytes })).reverse(), plain = JSON.parse(result.data);
    assert.match(await recorder(folder), /^1 reports equal, [1-9]\d* places/);
    result = await call({ step: 'report', index: 0 });
    const values = d => [d.start, d.end, d.series.map(s => [s.header, s.count, s.first, s.last]), d.pairs.map(p => [p.median, p.largest, p.bins, p.repeat])];
    same(values(JSON.parse(result.data)), values(plain));
    assert.match(result.page, /All 80 files with messages that are in the list of digests agree with it/);
    const found = JSON.parse(result.data), named = r => `${found.files[r.file - 1].name} line ${r.line}`;
    for (const p of found.pairs) if (p.largest) assert.ok(result.page.includes(`${named(p.at.left)}, ${named(p.at.right)}`));
    for (const x of found.silences) assert.ok(result.page.includes(`${named(x.before)} → ${named(x.after)}`));
    assert.ok(!result.page.includes('audio0'));

    // The same event in packed blocks. The page unpacks them itself.
    const blocks = [...syntheticBlocks({ ending: '.gz' })].map(([name, bytes]) => ({ name, bytes: new Uint8Array(bytes) }));
    assert.match(await recorder(blocks), /^1 reports equal, [1-9]\d* places/);
    result = await call({ step: 'report', index: 0 });
    same(values(JSON.parse(result.data)), values(plain));
    assert.match(result.page, /counts inside the file serial\.5000 of block\.1\.5000\.gz/);
    assert.match(result.page, /All 80 files with messages that are in the list of digests agree with it/);
    assert.equal(JSON.parse(result.data).files[0].sha256, createHash('sha256').update(blocks[0].bytes).digest('hex'));

    // The files of JRC and Danelec, with the folders above them and other files beside them. Without its folder a file of a JCY-1800 has no date.
    const listed = (files, above = 'usb/') => [...files].map(([path, bytes]) => ({ name: path.split('/').at(-1), path: above + path, bytes: new Uint8Array(bytes) }));
    for (const files of [syntheticJrc(), syntheticJrc({ stamped: true }), syntheticClocked(), syntheticClocked({ seconds: true }), [['x.vee', syntheticVee({ cut: false })]], [['x.VEE', syntheticVee({ cut: false, directory: true })]]]) {
      const all = listed(files), read = all.filter(f => !f.path.includes('Audio'));
      assert.match(await recorder(read.reverse()), /^1 reports equal, [1-9]\d* places/);
      result = await call({ step: 'report', index: 0 });
      assert.match(result.page, /No real export was available for a check/);
      assert.equal(JSON.parse(result.data).pairs.length, plain.pairs.length);
      await call({ step: 'start', files: all });
      const left = /One other file was chosen with the export and not read/, shown = (await call({ step: 'report', index: 0 })).page;
      if (all.length > read.length) assert.match(shown, left); else assert.doesNotMatch(shown, left);
    }
    const jrc = listed(syntheticJrc()).filter(f => f.path.includes('Log'));
    result = await call({ step: 'start', files: [plant, ...jrc] });
    assert.deepEqual([result.parts.length, result.open], [2, 1]);

    // A whole minute that is missing is said at the top, and not at the end only.
    await call({ step: 'start', files: jrc });
    assert.doesNotMatch((await call({ step: 'report', index: 0 })).page, /whole files were left out/);
    await call({ step: 'start', files: jrc.map((f, i) => (i === 4 ? { ...f, bytes: new Uint8Array() } : f)) });
    assert.match((await call({ step: 'report', index: 0 })).page, /whole files were left out before this report.*1 files could not be read/s);

    // Files that cannot be used say why.
    await assert.rejects(call({ step: 'start', files: jrc.map(({ path, ...f }) => f) }), /JCY-1800.*Choose the whole folder “Log”/);
    await assert.rejects(call({ step: 'start', files: [...jrc, ...jrc.map(f => ({ ...f, path: 'other/' + f.path }))] }), /more than one recording: usb\/Log and other\/usb\/Log/);
    await assert.rejects(call({ step: 'start', files: [...jrc, event] }), /is a log and was chosen together/);
    const fails = (files, expected, options) => assert.rejects(call({ step: 'start', files, options }), expected);
    await fails([{ name: 'a.vdr', bytes: text(['VDR']) }], /a\.vdr was not recognised.*the exports of FURUNO and some files of JRC and Danelec/);
    const empty = { name: 'a.txt', bytes: new Uint8Array() }, vee = { name: '1.VEE', bytes: text(['x']) };
    await fails([empty, vee], /^Error: 1\.VEE holds no period of a known layout\..*Do not choose “Export raw data”/);
    for (const path of ['202601010000/L_000012.log', '2026010100/20260101000000.dat', 'x/MainNMEA/a.vdr']) await fails([{ name: path.split('/').at(-1), path, bytes: text(['x']) }], /This looks like .*(JCY-1900|Highlander|Rutter)/);
    await fails([{ name: 'raw.txt', bytes: text(['$HEHDT,1.0,T*00', '$HEHDT,1.1,T*00']) }], /raw\.txt was not recognised\. Its lines begin with the message.*No other time/);
    await fails(blocks.filter(f => f.name !== 'Track.txt'), /Track\.txt is missing/);
    await fails(blocks.map(f => ({ ...f, name: f.name.replace('Track', 'track'), path: 'usb/' + f.name.replace('Track', 'track') })), /The file with the times is usb\/track\.txt/);
    // What can be read is said, and the file that stands in the way is named.
    await fails([plant, vee], /^Error: 1\.VEE holds no period/);
    await fails([event, empty, { name: 'notes.pdf', bytes: text(['x']) }], /^Error: a\.txt is empty\. Leave it out to read/);
    await fails([event, { name: 'notes.pdf', bytes: text(['x']) }], /^Error: notes\.pdf was not recognised.*Leave it out to read/);
    await fails([{ ...event, name: '260101,000000,DD,1.txt' }, { ...empty, name: '260101,000100,DD,1.txt' }], /^Error: 260101,000100,DD,1\.txt is empty/);
    same([await call({ step: 'advice', names: ['a.pcap'] }), (await call({ step: 'advice', names: ['X/1.vee'] })).slice(0, 15)], [null, 'This looks like']);
    // Blocks that gave no messages are all in the data.
    await call({ step: 'start', files: blocks.map((f, i) => (i > 1 && i < 9 && f.name.startsWith('block.') ? { ...f, bytes: f.bytes.subarray(0, 99) } : f)) });
    same(JSON.parse((await call({ step: 'report', index: 0 })).data).closed.length, blocks.slice(2, 9).filter(f => f.name.startsWith('block.')).length);
    // A readable log keeps its report, whatever its name.
    same((await call({ step: 'start', files: [{ ...event, name: 'L_000012.log' }] })).parts, ['L_000012.log']);
    await fails([...folder, folder[0]], /one recording only/);
    await fails([event, first], /not both/);
    await fails([{ name: 'other.pcap', bytes: new Uint8Array(plain0.bytes()) }, event], /Leave them out/);
    await fails([{ name: 'a.log', bytes: new Uint8Array() }], /empty/);
    await fails([], /No recording/);
    await fails([{ name: 'z.log', bytes: text(['2024-01-01T00:00:00Z $GPZDA,1*00']) }], /No position/, { labels: ['A'] });
    await fails([first], /Unsupported label/, { labels: ['../x'], zone: '+00:00' });

    // A line with a time but no message decides nothing, however long the start is.
    const stamp = (s, rest) => `2026-01-01T${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}.000Z ${rest}`, hdt2 = s => stamp(s, msg(`HEHDT,${value(s).toFixed(1)},T`));
    const started = (...head) => ({ name: 'GYRO.txt', bytes: text([...head, ...numbers.map(hdt2)]) });
    for (const head of [['Logger started'], ['DT,47.9,T*2B'], Array(1500).fill('Waiting for the device')]) {
      const file = started(...head.map(h => stamp(0, h)));
      same(await call({ step: 'start', files: [file] }), { ask: [{ name: 'GYRO.txt', label: 'GYRO' }], zone: false, dates: null });
      await call({ step: 'start', files: [file], options: { labels: ['GYRO'] } });
      assert.equal(JSON.parse((await call({ step: 'report', index: 0 })).data).series[0].count, 120);
    }
    assert.equal(recognise({ name: 'a.log', bytes: text([stamp(0, 'Prepared'), stamp(1, 'GYRO: ' + msg('HEHDT,50.0,T'))]) }).kind, 'prepared');
    await fails([{ name: 'a.txt', bytes: text([stamp(0, 'Logger started')]) }], /No position, heading/, { labels: ['A'] });
    // The core also ends a line at a single carriage return. So do the choice of the format and the search for the time.
    const returns = { name: 'cr.log', bytes: new TextEncoder().encode([stamp(0, 'Prepared'), ...numbers.map(s => hdt2(s).replace('$', 'GYRO: $'))].join('\r')) };
    assert.equal(recognise(returns).kind, 'prepared');
    await call({ step: 'start', files: [returns] });
    assert.equal(JSON.parse((await call({ step: 'report', index: 0, moment: '2026-01-01T00:01:00Z' })).data).series[0].count, 120);
    // Messages behind another text cannot be read. The page says so instead of a report without them.
    const behind = { name: 'all.log', bytes: text([stamp(0, 'Started'), ...numbers.map(s => hdt2(s).replace('$', 'GYRO 1: $'))]) };
    await fails([behind], /all\.log has the text “GYRO 1:” between the time and the message/);
    await fails([{ name: 'b.txt', bytes: text(numbers.map(s => row(s, 100, value(s)).replace('$', 'GYRO,$'))) }], /has the text “GYRO,” between/);

    // Files of the same name: one folder for each day or for each device. Every place names its folder.
    const inside = (folder, name, rows) => ({ name, path: `case/${folder}/${name}`, bytes: text(rows) });
    const days = [inside('2026-01-01', 'GYRO.txt', numbers.map(hdt2)), inside('2026-01-02', 'GYRO.txt', numbers.map(s => hdt2(s + 300)))];
    same(await call({ step: 'start', files: days }), { ask: days.map(f => ({ name: f.path, label: 'GYRO' })), zone: false, dates: null });
    await call({ step: 'start', files: days, options: { labels: ['GYRO', 'GYRO'] } });
    result = await call({ step: 'report', index: 0 });
    same(JSON.parse(result.data).files.map(f => f.name), days.map(f => f.path));
    assert.ok(result.page.includes('Recording 2: <b>case/2026-01-02/GYRO.txt'));
    const units = ['A1', 'A2', 'B1', 'B2'].map((folder, i) => inside(folder, 'data.log', numbers.map(s => stamp(s, msg(`HEHDT,${(value(s) + i).toFixed(1)},T`)))));
    result = await call({ step: 'start', files: units });
    same(result.ask.map(a => a.label), ['A1_data', 'A2_data', 'B1_data', 'B2_data']);
    await call({ step: 'start', files: units, options: { labels: result.ask.map(a => a.label) } });
    assert.match((await call({ step: 'report', index: 0 })).page, /case\/A1\/data\.log line \d+, case\/B2\/data\.log line \d+/);
    same((await call({ step: 'start', files: units.map(({ name, bytes }) => ({ name, bytes })) })).ask.map(a => a.name), [1, 2, 3, 4].map(n => `data.log (no. ${n})`));
    await fails([units[0], { ...units[1], bytes: new Uint8Array() }], /case\/A2\/data\.log is empty/);
    // Names without a letter to tell them apart: files written at the same time are different devices and must not be put together.
    const labels = async files => (await call({ step: 'start', files })).ask.map(a => a.label), again = (f, change) => ({ ...f, ...change });
    same(await labels([again(units[0], { path: 'case/1/data.log' }), again(units[1], { path: 'case/2/data.log' })]), ['data_1', 'data_2']);
    same(await labels([again(units[0], { path: 'ΔΕΞΙΑ/data.log' }), again(units[1], { path: 'ΑΡΙΣΤΕΡΑ/data.log' })]), ['data_1', 'data_2']);
    same(await labels([again(units[0], { name: '1.txt' }), again(units[1], { name: '2.txt' }), again(units[2], { name: 'Device_1.txt' })]), ['Device_2', 'Device_3', 'Device_1']);
    same(await labels([again(days[1], { path: 'case/02/GYRO.txt' }), again(days[0], { path: 'case/01/GYRO.txt' })]), ['GYRO', 'GYRO']);

    // Other logs beside the export of a recorder are refused. Other files are counted.
    const export1 = folder.filter(f => NEEDED.test(f.name));
    await fails([...export1, split[0]], /is a log and was chosen together with the export/);
    await fails([...export1, event], /event.* is a log and was chosen together/);
    await fails([...export1, behind], /all\.log is a log and was chosen together/);
    await call({ step: 'start', files: [...export1, { name: 'a.txt', bytes: text([stamp(0, 'Export finished')]) }, { name: 'b.jpg', bytes: new Uint8Array(9) }] });
    assert.match((await call({ step: 'report', index: 0 })).page, /2 other files were chosen with the export and not read/);
    await call({ step: 'start', files: export1 });
    assert.doesNotMatch((await call({ step: 'report', index: 0 })).page, /not read\. (It|They) w/);

    // The digest of the list is that of the file. A list in another encoding is refused.
    const encoded = new TextEncoder().encode('\ufeff' + SHIP);
    await call({ step: 'start', files: [plant] });
    result = await call({ step: 'report', index: 0, ship: encoded });
    assert.equal(JSON.parse(result.data).ship.sha256, createHash('sha256').update(encoded).digest('hex'));
    await assert.rejects(call({ step: 'report', index: 0, ship: new Uint8Array([...encoded.subarray(3), 0x23, 0xfd]) }), /letters that cannot be read/);
    await assert.rejects(call({ step: 'report', index: 0, ship: Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0) }), /spreadsheet or document/);

    // The time of the event lies in another part, between two parts, in another recording or nowhere.
    const long = { name: 'LONG.txt', bytes: text([...numbers, ...numbers.map(s => s + 46000), ...numbers.map(s => s + 90000)].map(s => stamp(s % 86400, msg(`HEHDT,${value(s).toFixed(1)},T`)).replace('01-01', s < 86400 ? '01-01' : '01-02'))) };
    const parts3 = (await call({ step: 'start', files: [long], options: { labels: ['G'] } })).parts, ask = (moment, more) => call({ step: 'report', index: 0, moment, ...more });
    assert.ok(parts3.length > 1);
    result = await ask('2026-01-02T01:00:30Z');
    same([result.index, result.note], [parts3.length - 1, `Part ${parts3.length} covers this time and was opened.`]);
    assert.ok(JSON.parse(result.data).moment);
    result = await ask('2026-01-02T01:00:30Z', { keep: true });
    same([result.index, JSON.parse(result.data).moment], [0, null]);
    assert.match(result.note, /does not cover the time of the event/);
    await assert.rejects(ask('2026-01-02T00:30:00Z'), /No part of the recording covers the chosen time\. One part ends at 2026-01-01 12:48:39 and the next begins at 2026-01-02 01:00:00/);
    await assert.rejects(ask('2026-01-03T00:00:00Z'), /outside the recording\. It covers 2026-01-01 00:00:00 to 2026-01-02 01:01:59/);
    await assert.rejects(ask('2026-02-30T00:00:00Z'), /not in the calendar/);
    // Midnight divides a recording. The other part is named if it holds some of the minutes, and a time between two messages is not called covered.
    const night = Array.from({ length: 1800 }, (_, i) => 85500 + i), late1 = { name: 'NIGHT.txt', bytes: text(night.map(s => `${new Date(Date.UTC(2026, 0, 1) + s * 1000 + 300).toISOString()} ${msg(`HEHDT,${value(s).toFixed(1)},T`)}`)) };
    same((await call({ step: 'start', files: [late1], options: { labels: ['G'] } })).parts, ['2026-01-01T0000.log', '2026-01-02T0000.log']);
    result = await ask('2026-01-02T00:00:30Z');
    assert.equal(result.note, 'Part 2 covers this time and was opened. “2026-01-01T0000” also holds messages from the 10 min before or the 5 min after this time. They are not in this report.');
    assert.match(result.page, /This part of the recording covers/); assert.doesNotMatch(result.page, /The recording covers|in the whole recording/);
    assert.match(result.page, /“2026-01-01T0000” also holds messages.*<br>This report covers part 2 of 2\. Above, “the recording” means this part only/);
    assert.equal((await ask('2026-01-02T00:12:00Z')).note, 'Part 2 covers this time and was opened.');
    await assert.rejects(ask('2026-01-02T00:00:00Z'), /One part ends at 2026-01-01 23:59:59\.300 and the next begins at 2026-01-02 00:00:00\.300 \(UTC\)/);
    await assert.rejects(ask('2026-01-01T23:45:00Z'), /outside the recording\. It covers 2026-01-01 23:45:00\.300 to 2026-01-02 00:14:59\.300 \(UTC\)/);
    // Parts of several interfaces overlap. The hole lies between the last message before the time and the first one after it.
    const face = (ip, spans) => spans.flatMap(([a, b]) => Array.from({ length: b - a }, (_, i) => [a + i, ip]));
    for (const turned of [0, 1]) {
      const stitched = { name: 'faces.pcapng', bytes: twoFaces([...face(turned, [[0, 600], [90000, 90600]]), ...face(1 - turned, [[0, 700], [89000, 90600]])].sort((a, b) => a[0] - b[0] || a[1] - b[1])) };
      assert.equal((await call({ step: 'start', files: [stitched] })).parts.length, 4);
      await assert.rejects(ask('2026-01-01T12:00:00Z'), /One part ends at 2026-01-01 00:11:39 and the next begins at 2026-01-02 00:43:20 \(UTC\)/);
    }
    await call({ step: 'start', files: [hdt('a.log', STOP - 600), hdt('b.log', STOP + 90000)] });
    await assert.rejects(ask(new Date((STOP + 90010) * 1000).toISOString().slice(0, 19) + 'Z'), /By its own clock “b\.log” covers it/);

    // The page itself. Nothing that was entered for one recording reaches the next one.
    const w = browser(), { $ } = w;
    await w.choose([first, other]);
    assert.ok(!$('ask').hidden && $('zone').required && $('zone').value === '');
    $('zone').value = '+03:00';
    await w.press('ask', 'onsubmit');
    assert.match(w.report(), /The logger clock was entered as UTC\+03:00\./);
    $('at').value = '2023-07-17 21:01:00'; $('clock2').value = '7';
    await w.press('moment', 'onsubmit');
    assert.match(w.report(), /<h2>At 21:01:00/);
    await w.choose([second]);
    same(['zone', 'at', 'clock2', 'offset'].map(id => $(id).value), ['', '', '', '+00:00']);
    // An error after the question keeps the question and its answers.
    $('names').querySelectorAll('input')[0].value = 'COM1'; $('zone').value = '+00:00';
    await w.press('ask', 'onsubmit');
    assert.match($('error').textContent, /Unsupported label: COM1/);
    same([$('error').hidden, $('ask').hidden, w.labels(), $('zone').value], [false, false, ['COM1'], '+00:00']);
    const allowed = new RegExp(`^(?:${$('names').querySelectorAll('input')[0].pattern})$`, 'v');
    same(['COM1', 'UDP', 'TCP', '1A', 'COM', 'COM1A', 'GPS-1', 'UDP_x'].map(x => allowed.test(x)), [false, false, false, false, true, true, true, true]);
    // The time of the event in the forms that people write.
    await w.press('network', 'onclick');
    assert.match(w.report(), /before 04:30:05/);
    for (const [typed, field, zone] of [['2026-01-01T04:30:05Z', '2026-01-01 04:30:05', '+00:00'], ['2026-01-01T07:30:05+03:00', '2026-01-01 07:30:05', '+03:00'], ['2026-01-01  10:15:05 +05:45', '2026-01-01  10:15:05', '+05:45'], ['2026-01-01 4:30:05z', '2026-01-01 4:30:05', '+00:00']]) {
      $('at').value = typed;
      await w.press('moment', 'onsubmit');
      same([$('error').hidden, $('at').value, $('offset').value], [true, field, zone]);
      assert.match(w.report(), /before 04:30:05/);
    }
    $('at').value = '01.01.2026 04:30';
    await w.press('moment', 'onsubmit');
    assert.equal($('error').textContent, 'Write the time as 2026-03-14 22:16:00 and choose its clock beside it.');
    // After the sample, the list of the ship does not bring its time back.
    await w.choose([plant]);
    await w.list({ name: 'ship.csv', bytes: encoded });
    same([$('error').hidden, $('shipname').textContent, $('at').value], [true, 'ship.csv', '']);
    assert.ok(w.data().includes(createHash('sha256').update(encoded).digest('hex')));
    assert.match(w.report(), /Give the time of the event/);
    await w.list({ name: 'bad.csv', bytes: Uint8Array.of(0x63, 0xfd) });
    same([$('error').hidden, $('result').hidden, $('shipname').textContent], [false, false, 'ship.csv']);
    // A list that is still being read when another recording is chosen does not reach it.
    let ready;
    const late = $('shipfile').onchange({ target: { files: [{ name: 'late.csv', arrayBuffer: () => new Promise(yes => { ready = yes; }) }] } });
    await w.choose([plant]);
    ready(encoded.buffer);
    await late;
    await w.press('moment', 'onsubmit');
    assert.equal($('shipname').textContent, 'none');
    // Another part is opened for the time, and a part without the time says so.
    await w.choose([long]);
    await w.press('ask', 'onsubmit');
    $('at').value = '2026-01-02 01:00:30';
    await w.press('moment', 'onsubmit');
    same([$('part').value, $('note').hidden], [String(parts3.length - 1), false]);
    $('part').value = '0';
    await w.press('part', 'onchange');
    assert.match($('note').textContent, /The report does not use it/);
    assert.doesNotMatch(w.report(), /The minutes around it/);
    $('part').value = String(parts3.length - 1);
    await w.press('part', 'onchange');
    assert.ok($('note').hidden && w.report().includes('The minutes around it'));
    // A change of the part that fails leaves the shown report with its own number.
    $('at').value = 'noon'; $('part').value = '0';
    await w.press('part', 'onchange');
    same([$('error').hidden, $('result').hidden, $('part').value], [false, false, String(parts3.length - 1)]);
    // The frame follows the width of the screen, not the bars of a phone that come and go.
    let tall = 1500;
    const content = { get scrollHeight() { if ($('view').style.height === '0') w.place(0); return tall; } };     // a page without its frame is short, so the browser goes to its top
    $('view').contentDocument = { body: {}, documentElement: content };
    $('view').onload();
    tall = 3000;
    w.place(700);
    w.turn(1000);
    assert.equal($('view').style.height, '1504px');
    w.turn(380);
    assert.equal($('view').style.height, '3004px');
    assert.equal(w.place(), 700);                                         // the reader stays at the same place
    // Too many bytes. A recorder that cannot be read is named before anything is loaded.
    const huge = name => ({ name, bytes: text(['x']), size: 600 * 1024 * 1024 });
    await w.choose([huge('1.vee')]);
    assert.match($('error').textContent, /^Choose up to 512 MB at once\. For a larger recording use tools\/vdr\.mjs on the command line\.$/);
    await w.choose([{ ...huge('20260101000000.dat'), path: '2026010100/20260101000000.dat' }]);
    assert.match($('error').textContent, /Highlander/);
    await w.choose([huge('a.pcap')]);
    assert.equal($('error').textContent, 'Choose up to 512 MB at once.');
    await w.choose([huge('block.1.5000'), huge('Track.txt')]);
    assert.match($('error').textContent, /^Choose up to 512 MB at once\. Of a longer export choose the file Track\.txt and a part of the blocks\.$/);
    // The files beside the export of a recorder, also a capture without the usual ending.
    await w.choose([...folder, split[0]]);
    assert.match($('error').textContent, /is a log and was chosen together/);
    await w.choose([...folder, { name: 'network.bin', bytes: plant.bytes }]);
    assert.equal($('part').options.length, 2);
    // The files of another recorder. Of sound and pictures beside them only the start is loaded.
    const huger = { name: 'A1000000.dat', path: 'usb/Audio/202601010200/A1000000.dat', size: 600 * 1024 * 1024, bytes: new Uint8Array(40000) };
    await w.choose([huger, ...jrc]);
    assert.match($('view').srcdoc, /One other file was chosen with the export and not read/);
    // A log beside the export whose messages begin after the first 32 KB is still found.
    await w.choose([...export1, { ...started(...Array(1500).fill(stamp(0, 'Waiting for the device'))), name: 'late.txt' }]);
    assert.ok(!$('error').hidden && $('error').textContent.startsWith('late.txt is a log and was chosen together'));
    // A dropped folder, an empty one, and one that the browser does not hand over.
    const reader = list => ({ isDirectory: true, createReader: () => { const steps = [list, []]; return { readEntries: yes => yes(steps.shift()) }; } });
    const entry = f => ({ isFile: true, fullPath: '/' + f.path, file: yes => yes(new File([f.bytes], f.name)) });
    await w.drop([reader(units.map(entry))]);
    same($('names').children.map(row => row.children[0].textContent), units.map(f => f.path));
    await w.drop([reader([])]);
    assert.match($('error').textContent, /The folder holds no files/);
    await w.drop([reader([{ isFile: true, file: (yes, no) => no(Error('A URI supplied to the API was malformed')) }])]);
    assert.match($('error').textContent, /Use the button “Choose a folder”/);

    // The stored page is the one that these sources make, and it cannot reach the network.
    const stored = readFileSync(new URL('../docs/index.html', import.meta.url), 'utf8');
    assert.ok(stored === page(), 'docs/index.html is out of date. Run: node web/build.mjs > docs/index.html');
    assert.match(stored, /default-src 'none'/);
    assert.match(stored, /@media\(max-width:600px\)\{[^\n]*#ask td\{display:block\}/);                      // names of files stay readable on a phone
    assert.ok(!/(src|href)="(?!https:\/\/github\.com\/rifatkinali\/)[^"]|@import|connect-src/.test(stored.slice(0, stored.indexOf('<script'))));
    console.log('Page: logger files, captures, prepared logs, places in the original files, messages, the entries on the page and the stored page pass.');
  }
} finally { rmSync(root, { recursive: true, force: true }); }
