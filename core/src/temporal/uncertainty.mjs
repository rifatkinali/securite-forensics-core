import {tuRequire} from './guards.mjs';
import {requireStep} from './tolerances.mjs';
import {readAnchors} from './sources.mjs';

// Only explicit, jointly identified events from one clock segment are comparable.
// A positive delta means B's stamp is later than A's. No timestamps are changed.
function tuAnchors(raw, boundMs) {
  if (boundMs !== null &&
      (!Number.isInteger(boundMs) || boundMs < 0 || boundMs > 600000)) {
    throw Error('Use a whole error bound from 0 to 600000 ms or leave it unknown.');
  }
  const {pairs, min, max, segment} = readAnchors(raw);
  // Intersect the closed intervals [delta - E, delta + E]. E is the combined
  // error per pair. The minimum feasible integer E is only a sensitivity limit.
  const spanMs = max - min;
  const minErrorMs = Math.ceil(spanMs / 2);
  let lowMs = null, highMs = null, state = 'unknown';
  if (boundMs !== null) {
    if (boundMs < minErrorMs) state = 'inconsistent';
    else {
      state = 'compatible';
      lowMs = max - boundMs;
      highMs = min + boundMs;
    }
  }
  return {pairs, lowMs, highMs, state, minErrorMs, spanMs, segment};
}

function tuDirection(ab){return ab[0]>0?'a-first':ab[1]<0?'b-first':'unresolved'}
function tuDifference(a,b){return [b[0]-a[1],b[1]-a[0]]}
function tuIntersections(deltas,e){
 const hi=Math.max(...deltas),lo=Math.min(...deltas),spanMs=hi-lo
 const common=e!==null&&hi-e<=lo+e
 return {spanMs,minErrorMs:Math.ceil(spanMs/2),state:e===null?'unknown':common?'compatible':'inconsistent',
         lowMs:common?hi-e:null,highMs:common?lo+e:null}
}
function tuCross(spec,gap,pad){
 if(spec.marker){
  const t=spec.marker.t
  return {name:spec.name,level:null,direction:null,marker:true,events:[{rangeMs:[t,t],refs:[spec.marker]}],maxStepMs:null}
 }
 const {name,points,level,direction:d}=spec
 tuRequire(points.length>=2&&[1,-1].includes(d)&&Number.isFinite(level),'Invalid threshold or too few samples.')
 const events=[]
 let maxStepMs=0
 for(let i=0;i<points.length;i++){
  const q=points[i]
  tuRequire(Number.isSafeInteger(q.t)&&Number.isFinite(q.v),'Invalid observation in '+name+'.')
  if(!i)continue
  const p=points[i-1],step=q.t-p.t
  tuRequire(step>0,'Non-increasing time in '+name+'.')
  requireStep(step,gap,name)
  maxStepMs=Math.max(step,maxStepMs)
  if(d*(p.v-level)<0&&d*(q.v-level)>=0){
   events.push({rangeMs:[p.t-pad,q.t+pad],refs:[p,q]})
  }
 }
 return {name,level,direction:d,marker:false,events,maxStepMs}
}
function tuInterval(data,e){
 const a=tuCross(data.a,data.maxGapMs,data.selectionMs),b=tuCross(data.b,data.maxGapMs,data.selectionMs)
 const out={type:'interval',a,b,state:'no-crossing',recordedMs:null,scenarioMs:null,scenarioState:null,
            selectionMs:data.selectionMs,maxGapMs:data.maxGapMs,additionalMs:[]}
 if(!a.events.length||!b.events.length)return out
 const ab=tuDifference(a.events[0].rangeMs,b.events[0].rangeMs)
 // Preserve every alternative in its own channel. Never auto-pair repeated
 // crossings in an imported file. Only named published first-crossing studies
 // may describe multiple endpoints against a unique reference.
 if(a.events.length!==1||b.events.length!==1){
  out.state='multiple'
  if(!data.firstStudy||a.events.length!==1)return out
  out.additionalMs=b.events.slice(1).map(x=>tuDifference(a.events[0].rangeMs,x.rangeMs))
 }
 out.recordedMs=ab
 out.state=tuDirection(ab)
 if(e!==null){
  out.scenarioMs=[ab[0]-e,ab[1]+e]
  out.scenarioState=tuDirection(out.scenarioMs)
 }
 return out
}

export {tuAnchors,tuDirection,tuDifference,tuIntersections,tuCross,tuInterval};
