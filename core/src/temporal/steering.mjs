import {auxiliary,envelope} from '../protocols/nmea0183.mjs';
// Integer microseconds. Never mix clocks on one axis.
function loggerUs(s) {
  const match =
    /^(19[89]\d|20[0-7]\d)-\d\d-\d\dT[0-2]\d:[0-5]\d:[0-5]\d(?:\.(\d{1,6}))?Z$/.exec(
      s,
    );
  if (!match) return null;
  const base = Date.parse(s.slice(0, 19) + "Z");
  if (
    !Number.isFinite(base) ||
    new Date(base).toISOString().slice(0, 19) !== s.slice(0, 19)
  )
    return null;
  return base * 1000 + Number((match[2] || "").padEnd(6, "0"));
}

function nearestAcross(table,rows,a,b,tolerance){
 const out=new Map(),ms=rows.map(r=>r.time?Date.parse(r.time.endsWith('Z')?r.time:r.time+'Z'):NaN)
 function nearest(id,k){
  let best=tolerance+1,winner=null
  for(let j=-1;j<=1;j++){
   const s=new Date(ms[id]+j*1000).toISOString().slice(0,19)
   const ids=table.get(s)?.[k]||[]
   for(const other of ids){
    const d=Math.abs(ms[id]-ms[other])
    if(d>tolerance)continue
    if(d<best){best=d;winner=ids.length===1?other:null}
    else if(d===best)winner=null
   }
  }
  return winner
 }
 for(const [s,slot] of table){
  if(slot[a]?.length!==1||slot[b]?.length>1)continue
  const i=slot[a][0],j=nearest(i,b)
  if(j!==null&&nearest(j,a)===i)out.set(s,[j])
 }
 return out
}
function rejectEquivalent(files){
 const normalized=files.map(f=>f.raw.replace(/\r\n?/g,'\n').replace(/\n$/,''))
 if(new Set(normalized).size<files.length)throw Error('Equivalent log contents, including possible line-ending copies. Review separately.')
}
// SR1 is deliberately separate from ST1. Never silently convert recorder time to UTC.
function steeringReview(files,groups={}) {
 rejectEquivalent(files)
 const types=['HTD','RSA','ROT','HDT'], rows=[], buckets=new Map(), clocks=new Set()
 const policy={sampleHz:1,maxSpreadMs:250,runSeconds:5,feedbackMinDeg:5,deltaDeg:3,rotMinDegMin:3,headingMinDeg:0.1}
 const sources=files.map(({name,sha256})=>({name,sha256}))
 if(!files.length||files.length>16||new Set(files.map(f=>f.sha256)).size!==files.length)throw Error('Choose 1–16 distinct files.')
 let prior=null, reversed=false
 for(const [file,f] of files.entries()){
  if(!f.raw||/[^\x20-\x7e\r\n]/.test(f.raw))throw Error('Expected non-empty printable ASCII logs.')
  prior=null
  for(const m of f.raw.matchAll(/([^\r\n]*)(?:\r\n|\r|\n|$)/g)){
   if(!m[0])continue
   const raw=m[1],r={file,line:prior?prior.line+1:1,start:m.index,end:m.index+m[0].length,raw}
   if(rows.length>=5000||raw.length>4096)throw Error('Limit 5,000 lines and 4,096 characters per line.')
   rows.push(r)
   const previous=prior
   prior=r
   r.last=previous?.last
   const iso=raw.match(/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z) ([!$].+)$/)
   const wrap=raw.match(/^\d{3}(?:\/\d\d){5}\/\d{3}\/\d{6}:<([a-z]\d+,\d+,\d+)>:\d+:\d+:\d+:\d+\|(\d\d)\/(\d\d)\/(\d{4}) (\d\d:\d\d:\d\d\.\d{3}) ([!$].+)$/)
   if(!iso&&!wrap){r.issue='Unsupported prefix';continue}
   const stamp=iso?iso[1]:wrap[4]+'-'+wrap[3]+'-'+wrap[2]+'T'+wrap[5]+'Z'
   r.clock=iso?'UTC':'Recorder DD/MM · zone unknown'
   clocks.add(r.clock)
   r.channel=wrap?.[1]||null
   r.body=iso?iso[2]:wrap[6]
   r.prefix=raw.slice(0,-r.body.length)
   if(loggerUs(stamp)===null){r.issue='Invalid time';continue}
   r.time=stamp.slice(0,23)
   if(r.last && r.last>r.time)reversed=true
   r.last=r.time
   if(!envelope(r.body)){r.issue=/^[!$][^*]+\*[\da-f]{2}$/i.test(r.body)?'Checksum mismatch':'Malformed envelope';continue}
   const a=r.body.slice(1,-3).split(','),k=r.kind=a[0].slice(-3)
   if(!types.includes(k)){r.issue='Outside steering scope';continue}
   let v
   if(k==='HTD'){
    // Narrow sample profile. Positive port magnitudes and signed port values are supported.
    if(/^\$[A-Z]{2}HTD,/.test(r.body)&&a.length===18&&a[1]==='V'&&/^-?\d+(\.\d+)?$/.test(a[2])&&Math.abs(+a[2])<=90&&['L','R'].includes(a[3])&&!(a[3]==='R'&&+a[2]<0))
     v=a[3]==='L'?-Math.abs(+a[2]):+a[2]
   }else if(a.length===(k==='RSA'?5:3))v=auxiliary(r.body)?.value
   if(!Number.isFinite(v)||Math.abs(v)>(k==='RSA'?90:720)){r.issue='Unsupported fields or status';continue}
   r.value=v
   const s=r.time.slice(0,19)
   if(!buckets.has(s))buckets.set(s,{})
   const b=buckets.get(s)
   ;(b[k]??=[]).push(rows.length-1)
  }
 }
 rows.forEach(r=>delete r.last)
 const stop=clocks.size>1?'Mixed clock bases':reversed?'Time reversal within file':null
 const frames=[],events=[]
 const rules=[
  ['Tracking difference',['HTD','RSA'],x=>Math.abs(x.HTD-x.RSA)>policy.deltaDeg],
  ['Opposite turn',['RSA','ROT'],x=>Math.abs(x.RSA)>=policy.feedbackMinDeg&&Math.abs(x.ROT)>=policy.rotMinDegMin&&x.RSA*x.ROT<0],
  ['Heading versus ROT',['ROT','HDT'],x=>Math.abs(x.ROT)>=policy.rotMinDegMin]
 ]
 const seconds=[...buckets.keys()].sort()
 const gaps=[]
 if(!stop)seconds.slice(1).forEach((s,i)=>{
  const missing=(Date.parse(s+'Z')-Date.parse(seconds[i]+'Z'))/1000-1
  if(missing>0)gaps.push({after:seconds[i],before:s,missing})
 })
 const edges=rules.map(([rule,keys,test])=>{
  let streak=0,longest=0,run=[],paired=0,active=null,previous,signature
  const [a,b]=keys
  const dependency=!groups[a]||!groups[b]?'Unknown':groups[a]===groups[b]?'Shared group':'Distinct groups declared'
  const matches=nearestAcross(buckets,rows,a,b,250)
  if(!stop)for(const s of seconds){
   const bucket=buckets.get(s),refs=keys.map(k=>bucket[k]||[])
   const match=matches.get(s)
   if(match)refs[1]=match
   const rr=refs.map(ids=>rows[ids[0]])
   const reason=refs.some(ids=>!ids.length)?'Missing':refs.some(ids=>ids.length>1)?'Ambiguous':Math.abs(Date.parse(rr[0].time+"Z")-Date.parse(rr[1].time+"Z"))>policy.maxSpreadMs?'Time spread':!match?'Ambiguous':null
   const frame={s,rule,refs,reason}
   frames.push(frame)
   if(reason){streak=0;run=[];active=null;continue}
   paired++
   const x=Object.fromEntries(rr.map(r=>[r.kind,r.value]))
   const sig=JSON.stringify(rr.map(r=>[r.channel,r.body.slice(1,6),a==='HTD'||r.kind==='HDT'?0:Math.sign(r.value)]))
   if(previous!==Date.parse(s+'Z')-1000||sig!==signature){streak=0;run=[];active=null}
   longest=Math.max(longest,++streak)
   previous=Date.parse(s+'Z');signature=sig
   if(!test(x)){run=[];active=null;continue}
   run.push({s,x,refs})
   if(run.length>policy.runSeconds)run.shift()
   if(run.length<policy.runSeconds)continue
   let delta=null
   if(b==='HDT'){
    delta=((x.HDT-run[0].x.HDT+540)%360)-180
    if(Math.abs(delta)<policy.headingMinDeg||Math.abs(delta)===180||delta*x.ROT>=0){active=null;continue}
   }
   if(!active){
    active={rule,dependency,from:run[0].s,to:s,firstWindow:run.slice(),delta}
    events.push(active)
   }else active.to=s
  }
  return {rule,a,b,dependency,paired,longest,excluded:stop?null:buckets.size-paired,episodes:events.filter(e=>e.rule===rule).length}
 })
 // Context never removes an event or changes recorder times.
 policy.followUpSeconds=8
 policy.confirmSamples=2
 policy.preSamples=2
 const byRule=new Map(rules.map(([name])=>[name,new Map()]))
 for(const f of frames)byRule.get(f.rule).set(f.s,f)
 function context(e){
  if(e.rule===rules[2][0])return null
  const index=byRule.get(e.rule),start=Date.parse(e.from+'Z')
  const sample=i=>{
   const f=index.get(new Date(start+1000*i).toISOString().slice(0,19))
   if(!f||f.reason)return null
   const pair=f.refs.map(ids=>rows[ids[0]])
   return {a:pair[0].value,b:pair[1].value,refs:f.refs.flat(),
    source:JSON.stringify(pair.map(r=>[r.channel,r.body.slice(1,6)]))}
  }
  const now=sample(0),prior=[sample(-2),sample(-1)]
  const result={status:'Insufficient history',refs:[],elapsedMs:null}
  if(prior.some(p=>!p||p.source!==now.source))return result
  result.refs=prior.flatMap(p=>p.refs)
  if(e.rule==='Opposite turn'){
   let reversed=false,run=0
   result.refs=[]
   for(let i=1;i<=10;i++){
    const p=sample(-i)
    if(!p||p.source!==now.source||p.b*now.b<=0||Math.abs(p.b)<3)break
    result.refs.unshift(...p.refs)
    run=p.a*now.a<0&&Math.abs(p.a)>=5?run+1:0
    if(run===2){reversed=true;break}
   }
   result.status=reversed?'Rudder reversed during continuing turn':'No qualifying reversal'
   return result
  }
  if(!prior.every(p=>p.a===prior[0].a&&Math.abs(p.a-p.b)<=3&&Math.abs(p.a-now.a)>3)){
   result.status='No qualifying order step'
   return result
  }
  let first=null,moved=false
  for(let i=0;i<=policy.followUpSeconds;i++){
   const p=sample(i)
   if(!p||p.source!==now.source||p.a!==now.a){
    result.status='Follow-up interrupted'
    return result
   }
   result.refs.push(...p.refs)
   if(Math.abs(p.b-prior[1].b)>0.1)moved=true
   if(Math.abs(p.b-now.a)>3){first=null;continue}
   if(first!==null){
    result.status='Feedback reached order band'
    result.elapsedMs=Date.parse(rows[first].time+'Z')-Date.parse(rows[now.refs[0]].time+'Z')
    return result
   }
   first=p.refs[1]
  }
  result.status=moved?'Movement without confirmed recovery':'No confirmed recovery in window'
  return result
 }
 for(const e of events)e.context=context(e)
 const orders=steeringOrders(rows,frames,stop)
 const timing=steeringTiming(rows,frames,edges,orders,[...clocks])
 return {format:'SR1',version:'0.9.14',policy,sources,groups,clocks:[...clocks],stop,gaps,rows,frames,edges,events,orders,timing}
}

// An order can be observable even when no five-sample alarm was triggered.
// A recorder without a time zone retains its local clock basis.
function steeringOrders(rows,frames,stop){
 const policy={bandDeg:3,movementDeg:0.1,confirmationSamples:2}
 const ledger={stop,policy,validHTD:0,invalidHTD:0,ambiguousHTD:0,baselines:0,
  unchanged:0,candidates:0,confirmed:0,interrupted:0,excluded:0,items:[]}
 const rejected=new Map()
 for(const [id,r] of rows.entries()){
  if(r.issue&&r.time&&(r.kind==='RSA'||/^\$[A-Z]{2}RSA,/.test(r.body))){
   const s=r.time.slice(0,19)
   if(!rejected.has(s))rejected.set(s,[])
   rejected.get(s).push(id)
  }
  if(r.kind==='HTD'&&!r.issue)ledger.validHTD++
  if(r.issue&&(r.kind==='HTD'||/^\$[A-Z]{2}HTD,/.test(r.body)))ledger.invalidHTD++
 }
 if(stop)return ledger
 const tick=s=>Date.parse(s+'Z')
 const sameSource=(a,b)=>a.file===b.file&&a.channel===b.channel&&a.body.slice(1,6)===b.body.slice(1,6)
 function discontinuity(a,b){
  if(tick(b.f.s)-tick(a.f.s)!==1000)return 'Order gap'
  if(!sameSource(a.h,b.h))return 'Order source changed'
  if(a.mode!==b.mode)return 'Mode changed'
  if(a.f.reason==='Missing'&&rejected.has(a.f.s))return 'Baseline feedback rejected'
  if(a.f.reason)return 'Baseline unavailable'
  if(b.f.reason==='Missing'&&rejected.has(b.f.s))return 'Feedback rejected'
  if(b.f.reason)return 'Feedback '+b.f.reason.toLowerCase()
  if(!sameSource(a.r,b.r))return 'Feedback source changed'
  return null
 }
 let prior=null,open=null,inBand=null
 function cite(f){
  open.refs.push(...f.refs[0],...f.refs[1])
  if(f.reason==='Missing'&&rejected.has(f.s))open.refs.push(...rejected.get(f.s))
 }
 function close(status,reason){
  open.status=status
  open.reason=reason
  open.refs=[...new Set(open.refs)].sort((a,b)=>a-b)
  ledger[status]++
  open=null
  inBand=null
 }
 function consume(frame){
  const r=frame.r
  const delay=tick(r.time)-tick(open.time)
  if(delay<0)return
  open.samples++
  open.sampleRefs.push(frame.f.refs[1][0])
  open.lastDeg=r.value
  open.errorDeg=open.targetDeg-r.value
  const shift=r.value-open.startDeg
  if(open.firstMovementMs===null&&Math.abs(shift)>policy.movementDeg+1e-9){
   open.firstMovementMs=delay
   open.initialMotion=open.targetDeg===open.startDeg?'from target':
    Math.sign(shift)===Math.sign(open.targetDeg-open.startDeg)?'toward':'away'
  }
  if(Math.abs(open.errorDeg)>policy.bandDeg){inBand=null;return}
  if(open.firstEntryMs===null)open.firstEntryMs=delay
  if(inBand===null){inBand=delay;return}
  open.confirmedEntryMs=inBand
  open.confirmationMs=delay
  close('confirmed','Two in band')
 }
 for(const f of frames){
  if(f.rule!=='Tracking difference'||!f.refs[0].length)continue
  if(f.refs[0].length!==1){
   if(open){cite(f);close('interrupted','Ambiguous order')}
   ledger.ambiguousHTD+=f.refs[0].length
   prior=null
   continue
  }
  const ref=f.refs[0][0],h=rows[ref],mode=h.body.split(',')[4]
  const curr={f,ref,h,mode,r:f.reason?null:rows[f.refs[1][0]]}
  if(!prior){ledger.baselines++;prior=curr;continue}
  const changed=h.value!==prior.h.value
  const reason=discontinuity(prior,curr)
  if(open){
   cite(f)
   if(reason||changed)close('interrupted',reason||'New order')
   else consume(curr)
  }
  if(changed){
   open={id:++ledger.candidates,commandRef:ref,previousRef:prior.ref,time:h.time,mode,
    previousDeg:prior.h.value,targetDeg:h.value,direction:h.value>prior.h.value?'increasing':'decreasing',
    startDeg:null,firstMovementMs:null,initialMotion:null,firstEntryMs:null,confirmedEntryMs:null,
    confirmationMs:null,lastDeg:null,errorDeg:null,samples:0,refs:[],startRef:null,sampleRefs:[]}
   ledger.items.push(open)
   cite(prior.f)
   cite(f)
   if(reason)close('excluded',reason)
   else if(tick(prior.r.time)>=tick(h.time))close('excluded','Baseline not earlier')
   else{
    open.startRef=prior.f.refs[1][0]
    open.startDeg=prior.r.value
    consume(curr)
   }
  }else ledger.unchanged++
  prior=curr
 }
 if(open)close('interrupted','End of recording')
 return ledger
}

// Signed differences use recorder prefixes only. Common arithmetic on civil
// timestamps preserves local offsets without assigning them a UTC zone.
function steeringTiming(rows,frames,edges,orders,clockBases){
 const streams=new Map(),millis=[]
 for(const [id,r] of rows.entries()){
  if(r.issue)continue
  millis[id]=Date.parse(r.time+'Z')
  const talker=r.body.slice(1,3)
  const key=JSON.stringify([r.file,r.channel,talker,r.kind])
  if(!streams.has(key))streams.set(key,{file:r.file,channel:r.channel,talker,kind:r.kind,firstRef:id,lastRef:id,count:0})
  const stream=streams.get(key)
  stream.lastRef=id
  stream.count++
 }
 const changes=new Set(orders.items.map(x=>x.commandRef))
 const feedback=new Map()
 const links=edges.map(({rule,a,b})=>{
  const out={rule,a,b,paired:0,crossSecond:0,rightBeforeLeft:0,preCommandPairs:a==='HTD'?0:null,
   minSignedMs:null,maxSignedMs:null,minRefs:null,maxRefs:null}
  for(const f of frames){
   if(f.rule!==rule||f.reason)continue
   const [i,j]=f.refs.map(r=>r[0]),ms=millis[i]-millis[j]
   out.paired++
   if(rows[i].time.slice(0,19)!==rows[j].time.slice(0,19))out.crossSecond++
   if(ms>0)out.rightBeforeLeft++
   if(a==='HTD'&&changes.has(i)){
    feedback.set(i,j)
    if(ms>0)out.preCommandPairs++
   }
   if(out.minSignedMs===null||ms<out.minSignedMs){out.minSignedMs=ms;out.minRefs=[i,j]}
   if(out.maxSignedMs===null||ms>out.maxSignedMs){out.maxSignedMs=ms;out.maxRefs=[i,j]}
  }
  return out
 })
 const offsets=orders.items.map(({id,commandRef,startRef,sampleRefs})=>{
  const pairedRef=feedback.get(commandRef)??null,firstRef=sampleRefs[0]??null
  const delta=i=>i===null?null:millis[i]-millis[commandRef]
  return {id,commandRef,startRef,startOffsetMs:delta(startRef),pairedRef,pairedOffsetMs:delta(pairedRef),
   firstRef,firstOffsetMs:delta(firstRef)}
 })
 return {basis:'Recorder prefixes',clockBases,stop:orders.stop,deviceTimeAvailable:false,
  latencyCorrectionApplied:false,groupEvidence:'Analyst declarations only',signedConvention:'Left minus right',orderConvention:'RSA minus HTD',
  streams:[...streams.values()],links,orders:offsets}
}

export {steeringReview};
