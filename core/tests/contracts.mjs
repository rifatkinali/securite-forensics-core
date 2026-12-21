import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import '../tools/integrity.mjs';
import {delayedLog} from './support.mjs';
const api=await import('../src/index.mjs');

const spec=JSON.parse(readFileSync(new URL('../contracts/v2.json',import.meta.url)));
const read=name=>readFileSync(new URL('./fixtures/'+name,import.meta.url));
const sha=b=>createHash('sha256').update(b).digest('hex');
const shape=(type,x)=>assert.deepEqual(Object.keys(x),spec.keys[type],type);
function unpack(artifact){
  shape('artifact',artifact);
  assert.ok(artifact.bytes instanceof Uint8Array);
  assert.equal(sha(artifact.bytes),artifact.sha256);
  const text=new TextDecoder().decode(artifact.bytes);
  const data=JSON.parse(text);
  assert.equal(JSON.stringify(data)+'\n',text);
  return data;
}
shape('exports',api);
assert.equal(api.contractVersion,spec.version);
const name='example-mc1.txt';
const files=[{name,bytes:read(name)}];
const map={bytes:read('example-sm2.json'),vessel:'LAB-01'};
const selection={left:1,right:3,windowMs:500};
const cases=JSON.parse(read('browser.json')).cases;
assert.equal(cases.length,7);
const latest=JSON.parse(read('browser-0.9.23.json'));
assert.equal(latest.cases.length,8);
for(const [i,c] of cases.entries()){
  const [left,right]=i>=2&&i<=5?[2,4]:[1,3];
  const inputMap=i>=1&&i<=4?map:null;
  const r=await api.analyzeSession({files,fixture:i!==6,map:inputMap,selection:{left,right,windowMs:c.window}});
  for(const [k,x] of Object.entries({result:r,view:r.view,report:r.report,
    comparison:r.report.comparison,sample:r.view.groups[0].data[0],assessment:r.assessment,
    observations:r.assessment.observations,declarations:r.assessment.declarations,
    verdict:r.assessment.assessment}))shape(k,x);
  const mc=unpack(r.mc1),si=unpack(r.si1);
  assert.equal(mc.schema,spec.schemas.report);
  assert.equal(mc.comparison.gapThresholdNs,spec.units.gapThresholdNs);
  assert.ok(spec.units.distance.includes(mc.comparison.unit));
  assert.equal(si.schema,spec.schemas.assessment);
  assert.equal(si.build,spec.reference);
  assert.equal(si.assessment.independence,'unverified');
  assert.equal(si.reportSha256,r.mc1.sha256);
  assert.equal(si.mapSha256,inputMap?sha(inputMap.bytes):null);
  assert.equal(mc.comparison.matched,c.matched);
  assert.equal(r.mc1.sha256,c.mc);
  assert.equal(r.si1.sha256,latest.cases[i].si);
  assert.equal(r.mapCoverage?.sha256??null,latest.cases[i].coverage);
  assert.equal(r.assessment.assessment.repeats,latest.cases[i].repeats);
  // The SI1/1 record is still reproduced byte for byte from the unchanged functions.
  const first={...api.independenceAssessment(r.view.summary,r.assessment.observations,r.mapped),reportSha256:r.mc1.sha256};
  assert.equal(sha(JSON.stringify(first)+'\n'),c.si);
  assert.equal(si.declarations.device,c.device);
  if(inputMap){
    shape('mapping',r.mapped);
    const cover=unpack(r.mapCoverage);
    shape('mapCoverage',cover);
    assert.equal(cover.schema,spec.schemas.mapCoverage);
    assert.equal(cover.mapSha256,si.mapSha256);
    assert.equal(mc.sourceMap.schema,spec.schemas.mapping[1]);
  }else{
    assert.ok(!Object.hasOwn(mc,'sourceMap'));
    assert.equal(r.coverage,null);
    assert.equal(r.mapCoverage,null);
  }
  assert.equal(typeof r.view.groups[0].data[0].t,'bigint');
  for(const pair of mc.comparison.pairs){
    shape('pair',pair);
    for(const loc of [pair.left,pair.right]){
      shape('location',loc);
      assert.match(loc.tNs,/^-?\d+$/);
      const [lo,hi]=loc.sentence;
      const raw=files[loc.file-1].bytes.subarray(lo,hi).toString('ascii');
      assert.equal(api.decodeSentence(raw).error,'');
      assert.equal(api.compareDecode(raw).reason,'');
    }
    assert.equal(pair.left.seg,pair.right.seg);
    assert.ok(BigInt(pair.deltaNs)<=api.matchingLimitNs(c.window));
  }
}
// A copy delayed by 600 ms has no identical pair in a 500 ms window. The repeat search finds it.
const feed=latest.cases[7],delayed=delayedLog();
assert.equal(sha(delayed),feed.input);
const copy=await api.analyzeSession({files:[{name:'delayed.txt',bytes:delayed}],selection:{left:1,right:2,windowMs:feed.window}});
shape('repeats',copy.assessment.repeats);
assert.equal(copy.assessment.observations.identical,0);
assert.deepEqual([copy.assessment.assessment.repeats,copy.assessment.repeats.lag.medianMs],['sustained',600]);
assert.deepEqual([copy.mc1.sha256,copy.si1.sha256],[feed.mc,feed.si]);

const inventory=await api.analyzeSession({files});
assert.equal(inventory.si1,null);
assert.equal(inventory.assessment,null);
const mapOnly=await api.analyzeSession({files,map});
assert.equal(mapOnly.si1,null);
assert.equal(unpack(mapOnly.mapCoverage).declared,4);
assert.equal(unpack(inventory.mc1).comparison,null);
const old=await api.analyzeSession({files,selection,map:{...map,bytes:read('example-sm1.json')}});
assert.equal(old.mapped.schema,spec.schemas.mapping[0]);
assert.equal(old.assessment.declarations.receiver,'unresolved');
assert.equal(api.topologyRoutes(old.paths,old.view.summary,old.mapped).count,4);
const packet='case-003.pcap';
const pooled=await api.analyzeSession({files:[{name:packet,bytes:read(packet)}],pool:true,
  selection:{left:1,right:4,windowMs:500}});
const pairs=unpack(pooled.mc1).comparison.pairs;
assert.equal(pairs.length,51);
assert.equal(unpack(pooled.si1).mapSha256,null);
for(const [i,pair] of pairs.entries()){
  assert.deepEqual([pair.left.packet,pair.right.packet,pair.deltaNs],[2*i+1,2*i+2,'55000000']);
}
for(const [bad,pattern] of [
  [{files:[]},/1,024/],[{files:[...files,...files]},/one ISO Z/],
  [{files:Array(2).fill({name:packet,bytes:read(packet)})},/Repeated/],
  [{map:{...map,vessel:'X'}},/vessel alias/],
  [{selection:{...selection,right:1}},/different series/],
  [{selection:{...selection,windowMs:5001}},/5000/]
])await assert.rejects(api.analyzeSession({files,selection,...bad}),pattern);

// Mutating caller buffers after submission must not change the result.
const original=read(name),raw=read('example-sm2.json');
const pending=api.analyzeSession({files:[{name,bytes:original}],selection,fixture:true,map:{...map,bytes:raw}});
original.fill(0);raw.fill(0);
assert.equal((await pending).si1.sha256,latest.cases[1].si);
const anchors=new TextEncoder().encode('event_id,clock,ms,segment\np,A,0,s\nq,A,2000,s\np,B,99,s\nq,B,2101,s\n');
for(const [errorMs,state] of [[null,'unknown'],[0,'inconsistent'],[1,'compatible']]){
  const out=await api.analyzeTiming({name:'events.csv',bytes:anchors},{mode:'anchors',errorMs,basis:'Synthetic'});
  const t=unpack(out.tu1);
  shape('timing',t);
  assert.equal(t.format,spec.schemas.timing);
  assert.equal(t.analysis.state,state);
}
const options={mode:'steering',first:1,last:18,level:6,direction:1,maxGapMs:1000,basis:'Synthetic'};
const log={name:'observer-fast.txt',bytes:read('observer-fast.txt')};
for(const [errorMs,expected] of [[null,null],[1009,'a-first'],[1010,'unresolved']]){
  const t=unpack((await api.analyzeTiming(log,{...options,errorMs})).tu1);
  shape('timing',t);
  assert.deepEqual(t.analysis.recordedMs,[1010,3010]);
  assert.equal(t.analysis.scenarioState,expected);
  assert.deepEqual([t.correctionApplied,t.physicalDelayMs,t.cause],[false,null,null]);
}
console.log('PASS · contract v2 · 8 pinned MC1/SI1 exports · SI1/1 digests preserved · 51 pooled pairs · TU1 anchors and steering · input isolation');
