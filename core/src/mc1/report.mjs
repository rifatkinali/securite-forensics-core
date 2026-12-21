import {comparePairs} from './matching.mjs';

export function compareView(session,pool){
  const map=new Map();
  for(const s of session.samples){
    const origin={...s.origin};
    if(pool&&origin.flow){
      // Only remove the source port. Keep VLAN stack, source address, destination and all TAG labels.
      const key=origin.flow.replace(/:\d+ → /,':* → ');
      if(key===origin.flow)throw Error('Unknown endpoint notation. Use exact paths.');
      origin.flow=key;
    }
    const key=JSON.stringify([s.header,s.layout,origin]);
    if(!map.has(key)){
      if(map.size>=8192)throw Error('Over 8,192 observed series. Use a shorter capture.');
      map.set(key,{meta:{id:map.size+1,kind:s.kind,header:s.header,origin,layout:s.layout,count:0,paths:0},data:[],flows:new Set()});
    }
    const x=map.get(key);
    x.flows.add(s.origin.flow||'text');
    x.meta.paths=x.flows.size;x.meta.count++;x.data.push(s);
  }
  const groups=[...map.values()];
  const summary={...session.summary,grouping:pool?'Ignore UDP source port only':'Exact observed paths',pooled:pool,series:groups.map(g=>g.meta)};
  return {groups,summary};
}

export function compareReport(view,l,r,windowMs){
  const report={...view.summary,comparison:null};
  if(l===null&&r===null)return report;
  const a=view.groups[l-1],b=view.groups[r-1];
  if(!Number.isInteger(l)||!Number.isInteger(r)||l===r||!a||!b||a.meta.kind!==b.meta.kind)
    throw Error('Choose two different series of the same quantity.');
  const {pairs,...stats}=comparePairs(a.data,b.data,windowMs);
  const loc=x=>({...x.ref,tNs:String(x.t),seg:x.seg,flow:x.origin.flow||null});
  report.comparison={series:[l,r],windowMs,gapThresholdNs:'10000000000',
    method:'Reciprocal unique nearest within segment, inclusive window, no reuse. Sphere radius 6371000 m or absolute circular angle. Identical compares the exact field string after the header.',
    ...stats,pairs:pairs.map(({l:i,r:j,...v})=>({left:loc(a.data[i]),right:loc(b.data[j]),...v}))};
  return report;
}
