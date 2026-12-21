import assert from 'node:assert/strict';
import '../tools/integrity.mjs';
import {readFileSync} from 'node:fs';
import {file, capture, head, msg} from './support.mjs';
const {compareSession, compareView, sourceMapping: mapping, sourceCoverage} = await import('../src/index.mjs');
const cover = (view, bytes) => sourceCoverage(view, bytes, 'a'.repeat(64), JSON.parse(bytes).vessel);
const viewOf = (bytes, pool = false) => compareView(compareSession([file('test', bytes)]), pool);
const encode = map => Buffer.from(JSON.stringify(map));

const map = JSON.parse(readFileSync(new URL('./fixtures/example-sm1.json', import.meta.url)));
const demo = viewOf(readFileSync(new URL('./fixtures/example-mc1.txt', import.meta.url)));
const full = cover(demo, encode(map));
assert.deepEqual([full.declared, full.observed, full.missing], [4,4,0]);
assert.deepEqual(full.rules.map(r => r.inRange), map.rules.map(r => demo.groups.find(g =>
  g.meta.header === r.header && g.meta.origin.port === r.origin.port).meta.count));

// The mapping report drops an unused rule. Coverage keeps it with the reason.
const spare = {...map.rules[1], id:'SPARE', origin:{...map.rules[1].origin, port:'COM77'}};
const silent = {...map.rules[1], id:'SILENT', header:'GLRMC'};
const extended = {...map, rules:[...map.rules, spare, silent]};
const mapped = mapping(demo, encode(extended), 'a'.repeat(64), map.vessel);
assert(!JSON.stringify(mapped).includes('SPARE'));
const partial = cover(demo, encode(extended));
assert.deepEqual([partial.declared, partial.observed, partial.missing], [6,4,2]);
const get = (r, id) => r.rules.find(x => x.id === id);
assert.equal(get(partial, 'SPARE').status, 'no-eligible-observation');
assert.equal(get(partial, 'SPARE').headerInSession, demo.summary.headers['raw:' + spare.header]);
assert.equal(get(partial, 'SILENT').headerInSession, 0);
// Every observed rule here is also a candidate in the mapping report, and the reverse.
assert.deepEqual(partial.rules.filter(r => r.status === 'observed').map(r => r.id), mapped.declaration.rules.map(r => r.id));

// Exclusive end, nanoseconds and pooled ports. A rejected fix is not an eligible observation.
const flow = port => '192.0.2.3:' + port + ' → 239.0.0.1:2000';
const rule = (id, port, header = 'HEHDT') => ({id, header, layout:'UDP', origin:{flow:flow(port)}, device:null, multiplexer:null, receiver:null});
const config = {schema:'SECURITE-SM1/2', vessel:'V', revision:'1', basis:'x', validFrom:'1970-01-01T00:00:01Z',
  validUntil:'1970-01-01T00:00:05.000000001Z', devices:[], multiplexers:[], receivers:[], rules:[rule('in',10), rule('late',11), rule('void',12,'GPRMC')]};
const bytes = capture([5,0,10,head], [5,1,11,head], [5,1,12,msg('GPRMC,120000,V,,,,,,,010126,,,N')]);
for (const pool of [false, true]) {
  const r = cover(viewOf(bytes, pool), encode(config));
  assert.deepEqual(r.rules.map(x => [x.id, x.status, x.inRange, x.outside, x.headerInSession]), [
    ['in','observed',1,0,2], ['late','outside-only',0,1,2], ['void','no-eligible-observation',0,0,1]]);
  assert.equal(r.rules[0].receiver, null);
}
assert(!('receiver' in full.rules[0]));
console.log('Map coverage passed · unused, silent, rejected and out-of-range rules, exact time limits and port grouping');
