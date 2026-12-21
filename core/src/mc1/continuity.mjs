// One counter per session, shared by within-file and between-file checks.
const billion=1000000000n,cut=10n*billion;
export function utc(s){
  const m=/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?Z$/.exec(s);
  if(!m)return null;
  const t=Date.parse(m[1]+'Z');
  if(!Number.isFinite(t)||new Date(t).toISOString().slice(0,19)!==m[1])return null;
  return BigInt(t)*1000000n+BigInt((m[2]||'').padEnd(9,'0'));
}
export function ptime(s){
  const [sec,part]=s.split('.');
  return BigInt(sec)*billion+BigInt(part.padEnd(9,'0'));
}

export function createGapCheck(){
  let gapsCount=0;
  const checkGap=(a,b,which)=>{
    if(b<a)throw Error('Time runs backwards in file '+which+'. Split the recording before comparing.');
    if(b-a<=cut)return null;
    if(++gapsCount>10000)throw Error('Too many time gaps. Use a shorter capture.');
    return {beforeNs:String(a),afterNs:String(b),durationNs:String(b-a)};
  };
  return checkGap;
}

// Consumes session-owned blocks, replacing local offsets with global segments.
export function assignSegments(blocks,checkGap){
  blocks.sort((a,b)=>a.first<b.first?-1:a.first>b.first?1:a.file-b.file);
  const gaps=[],samples=[];
  let prev=null;
  for(const block of blocks){
    if(prev){
      if(block.first<prev.last)throw Error('Overlapping file times. Select non-overlapping parts of one recording.');
      const gap=checkGap(prev.last,block.first,block.file);
      if(gap)gaps.push({...gap,file:block.file,previousFile:prev.file});
    }
    for(const s of block.samples){s.seg=1+gaps.length+s.local;delete s.local;samples.push(s)}
    gaps.push(...block.gaps);prev=block;
  }
  return {gaps,samples};
}
