import {tuRequire,tuInt,tuKeys} from './guards.mjs';
import {tuLog} from './sources.mjs';
import {tuAnchors,tuInterval} from './uncertainty.mjs';

export function tuReport(book,bookHash,p,f=null,steeringReview,study){
 const e=p.errorMs
 tuRequire(e===null||tuInt(e,0,600000),'Use a whole total error bound from 0 to 600000 ms or leave it blank.')
 const result={format:'TU1',version:'0.9.17-lab',parameters:p,source:null,analysis:null,correctionApplied:false,physicalDelayMs:null,cause:null}
 if(p.mode==='case'){
  tuKeys(p,'mode id errorMs angleCd jitterMs')
  const d=book.find(z=>z.id===p.id)
  tuRequire(d&&!f,'Unknown case or unexpected file.')
  tuRequire(typeof study==='function','Casebook analysis requires a study adapter.')
  study(result,book,bookHash,p,d,e)
 }else{
  tuRequire(f&&typeof f.name==='string'&&f.name.length<=255&&f.name.trim()&&!/[\x00-\x1f\x7f]/.test(f.name)&&/^[0-9a-f]{64}$/.test(f.sha256),'Missing source identity.')
  tuRequire(typeof f.raw==='string'&&f.raw.length<=2097152&&!/[^\x20-\x7e\r\n]/.test(f.raw),'Use an ASCII file up to 2 MiB.')
  tuRequire(typeof p.basis==='string'&&p.basis.trim()===p.basis&&p.basis.length>0&&p.basis.length<=140&&!/[\x00-\x1f\x7f]/.test(p.basis),'Supply a short evidence reference, up to 140 characters.')
  result.source={name:f.name,sha256:f.sha256,bytes:f.raw.length}
  if(p.mode==='anchors'){
   tuKeys(p,'mode errorMs basis')
   const x=tuAnchors(f.raw,e)
   const steps=x.pairs.slice(1).map((pair,i)=>{
    const prev=x.pairs[i],changeMs=pair.deltaMs-prev.deltaMs
    const rangeMs=e===null?null:[changeMs-2*e,changeMs+2*e]
    return {from:prev.id,to:pair.id,changeMs,rangeMs,
            state:rangeMs===null?'unknown':rangeMs[0]>0?'increase':rangeMs[1]<0?'decrease':'unresolved'}
   })
   result.analysis={type:'anchors',...x,steps}
  }else{
   tuRequire(p.mode==='steering','Unknown input mode.')
   tuKeys(p,'mode errorMs basis first last level direction maxGapMs')
   const d=tuLog(f,p,steeringReview)
   result.source.senders=d.senders
   result.source.clock='UTC'
   result.analysis=tuInterval(d,e)
  }
 }
 return result
}
