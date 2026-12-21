import {channelScan} from '../capture/index.mjs';
import {compareDecode} from '../analysis/eligibility.mjs';
import {utc,ptime,createGapCheck,assignSegments} from './continuity.mjs';

// MC1/1. One analyst-defined session per load. Read only already captured bytes.
// CI1 provides provenance. Never reconstruct an epoch from GNSS or a TAG clock.
export function compareSession(input,fixture=false){
  if(!Array.isArray(input)||!input.length||input.length>1024)throw Error('Choose 1 to 1,024 files from one session.');
  const used=new Set(),blocks=[], files=[], skipped=new Map(),headers={};
  const counts={files:input.length,empty:0,frames:0,udp4:0,xorValid:0,udpWithoutValid:0,reviewLines:0,otherFrames:0,otherHeaders:0,eligible:0,rejected:0};
  let total=0,records=0,clock='';
  function exclude(reason,ref,header){
    counts.rejected++;
    if(!skipped.has(reason))skipped.set(reason,{reason,count:0,first:{...ref,header}});
    const entry=skipped.get(reason); entry.count++;entry.last={...ref,header};
  }
  const checkGap=createGapCheck();
  for(const [index,src] of input.entries()){
    const {bytes:b,name,sha256}=src;
    if(!b||typeof name!=='string'||!/^[a-f0-9]{64}$/.test(sha256))throw Error('Missing file identity.');
    total+=b.length;
    if(total>128*1024*1024)throw Error('Use one session up to 128 MiB.');
    const file=index+1, meta={file,name,sha256,bytes:b.length};
    files.push(meta);
    if(!b.length){counts.empty++;meta.state='Empty · excluded';continue}
    if(used.has(sha256))throw Error('Repeated file content at file '+file+'. Remove duplicate inputs.');
    used.add(sha256);
    const block={file,first:null,last:null,gaps:[],samples:[]};
    let packet=0,withXor=0,lastXor=0,sampleTime=null;
    const ts=t=>{
      if(t===null)return;
      if(block.first===null)block.first=t;
      if(block.last!==null){
        const gap=checkGap(block.last,t,file);
        if(gap)block.gaps.push({...gap,file});
      }
      block.last=t;
    };
    const report=channelScan(b,(g,r)=>{
      if(++records>500000)throw Error('Over 500,000 records. Split the session.');
      if(r.packet){
        if(packet!==r.packet){packet=r.packet;sampleTime=ptime(r.pcapSeconds);ts(sampleTime)}
      }else{
        sampleTime=r.logUTCText?utc(r.logUTCText):null;ts(sampleTime);
      }
      if(g.state!=='XOR OK')return;
      const h=(g.layout.includes(' + TAG')?'TAG:':'raw:')+g.address.slice(1);
      headers[h]=(headers[h]||0)+1;
      if(r.packet&&lastXor!==packet){withXor++;lastXor=packet}
      if(!/^\$[A-Z]{2}(?:RMC|GGA|HDT|THS)$/.test(g.address)||g.address.startsWith('$P')){
        counts.otherHeaders++;return;
      }
      const [a,z]=r.sentenceRange;
      const d=compareDecode(String.fromCharCode(...b.subarray(a,z)));
      if(!d)throw Error('Unexpected header.');
      const ref={file,packet:r.packet||null,line:r.line,range:r.range,sentence:r.sentenceRange};
      if(d.reason)return exclude(d.reason,ref,d.header);
      if(sampleTime===null)return exclude('Missing or invalid ISO Z arrival',ref,d.header);
      if(!Object.keys(g.origin).length)return exclude('Unlabelled text path',ref,d.header);
      if(++counts.eligible>100000)throw Error('Over 100,000 comparable observations. Split the session.');
      block.samples.push({t:sampleTime,local:block.gaps.length,ref,origin:g.origin,layout:g.layout,...d});
    });
    const basis=report.kind==='Log'?'ISO Z':'PCAP';
    if(clock&&clock!==basis)throw Error('Keep PCAP and text clocks in separate sessions.');
    clock=basis;
    if(basis==='ISO Z'&&input.length>1)throw Error('Use one ISO Z text log or one set of PCAPs.');
    Object.assign(meta,{state:report.kind,firstNs:block.first===null?null:String(block.first),lastNs:block.last===null?null:String(block.last),
      frames:report.frames,udp4:report.udp,xorValid:report.accepted,reviewLines:report.review,otherFrames:report.excluded,
      udpWithoutValid:report.udp-withXor,eligible:block.samples.length});
    for(const k of ['frames','udp4','xorValid','reviewLines','otherFrames','udpWithoutValid'])counts[k]+=meta[k];
    if(block.first!==null)blocks.push(block);
  }
  if(!clock)throw Error('All selected files are empty.');
  const {gaps,samples}=assignSegments(blocks,checkGap);
  if(counts.xorValid!==counts.eligible+counts.rejected+counts.otherHeaders)throw Error('Accounting mismatch.');
  return {summary:{schema:'SECURITE-MC1/1',build:'0.9.19-lab',fixture,clock,files,counts,headers,
    segments:blocks.length?1+gaps.length:0,gaps,excluded:[...skipped.values()],
    timeOrder:blocks.map(b=>b.file),offsets:'File, line and packet start at 1. Byte ranges are zero based, end excluded. Times in integer epoch ns.',
    scope:'One session selected by the analyst. Arrival-time comparisons only. Device identities, independence, clock accuracy and cause are unresolved.'},samples};
}
