import { channelPcap } from './pcap.mjs';

// CI1 is a syntax inventory. It does not decide sensor identity or event time.
export function channelScan(b, visit = null) {
  if (!b.length || b.length > 32*1024*1024) throw Error('Select a non-empty file up to 32 MiB.');
  const buckets = new Map(), types = new Set(), channels = new Set();
  let excluded=0, records=0, frames=0, rows=0, accepted=0, tagged=0, grouped=0, udp=0;
  const xor=s=>{let n=0;for(let i=0;i<s.length;i++)n^=s.charCodeAt(i);return n};
  function add(ref, layout, origin, address, state, note='', shape='') {
    if (++records>250000) throw Error('Limit of 250,000 records. No partial report.');
    const key=JSON.stringify([layout,origin,address,state,note,shape]);
    if(!buckets.has(key)){
      if(buckets.size>=2048) throw Error('Limit of 2,048 inventory groups. No partial report.');
      buckets.set(key,{layout,origin,address,state,note,shape,count:0,first:ref,last:ref});
    }
    const x=buckets.get(key); x.count++; x.last=ref;
    if(visit)visit(x,ref);
    if(state==='XOR OK'){
      accepted++; types.add(address);
      channels.add(JSON.stringify([layout,origin]));
    }
  }
  function record(start,end,line,packet,prefix){
    rows++;
    const ref=packet?{packet:packet.packet,packetRange:[packet.start,packet.end],line,
      pcapSeconds:packet.clock,range:[start,end]}:{line,range:[start,end]};
    let origin=packet?{flow:packet.source}:{};
    let layout=prefix?'UdPbC':packet?'UDP':'Text';
    const skip=why=>add(ref,layout,origin,'',why);
    if(end===start)return skip('Empty');
    if(end-start>4096)return skip('Over 4096 bytes');
    if(!packet&&start===0&&b[0]===239&&b[1]===187&&b[2]===191)start+=3;
    let s='';
    for(let i=start;i<end;i++){
      if((b[i]<32&&b[i]!==9)||b[i]>126)return skip('Non-ASCII or binary');
      s+=String.fromCharCode(b[i]);
    }
    if(!packet){
      // Prefixes are literal text only. Preserve all clock digits, infer no zone.
      let m=/^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(?:\.\d{1,9})?)\s+/.exec(s);
      if(m){
        ref.logLocal=m[1];s=s.slice(m[0].length);layout='Local time';
      } else if((m=/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z)\s+/.exec(s))){
        ref.logUTCText=m[1];s=s.slice(m[0].length);layout='ISO Z';
      } else if((m=/^NAV (\d{4}\/\d\d\/\d\d [\d:.]+) ([\w.-]{1,64}) /.exec(s))){
        ref.logText=m[1];origin.object=m[2];layout='NAV';s=s.slice(m[0].length);
      } else if((m=/^(\d\d\/\d\d\/\d{4},[\d:.]+),/.exec(s))){
        ref.logText=m[1];layout='SCS';s=s.slice(m[0].length);
      }
      if(!origin.object&&(m=/^(?:([A-Za-z0-9_.-]{1,64})\s+)?(COM\d{1,5}|UDP|TCP):[ \t]+/.exec(s))){
        if(m[1])origin.object=m[1];
        origin.port=m[2];layout+=' + port';s=s.slice(m[0].length);
      }else if(!origin.object&&(m=/^([A-Za-z][A-Za-z0-9_.-]{0,63}):[ \t]+(?=[!$\\])/.exec(s))){
        origin.object=m[1];layout+=' + object';s=s.slice(m[0].length);
      }
    }
    if(s.startsWith('\\')){
      layout+=' + TAG';
      const m=/^\\([^*\\^]{1,240})\*([A-Fa-f0-9]{2})\\/.exec(s);
      if(!m||xor(m[1])!==parseInt(m[2],16))return skip('Unverified TAG');
      const tags=new Map();
      for(const pair of m[1].split(',')){
        const kv=/^([a-z]):([ -~]+)$/.exec(pair);
        if(!kv||tags.has(kv[1]))return skip('Unsupported TAG fields');
        tags.set(kv[1],kv[2]);
      }
      if(tags.has('s')){
        if(!/^[a-zA-Z0-9_.-]{1,48}$/.test(tags.get('s')))return skip('Unsupported source label');
        origin.s=tags.get('s');
      }
      if(tags.has('c'))ref.tagClockText=tags.get('c');
      if(tags.has('g'))grouped++;
      tagged++;s=s.slice(m[0].length);
    }
    const h=/^([!$][A-Z0-9]{3,10}),/.exec(s);
    if(!h)return skip('Unrecognized syntax');
    const address=h[1];
    ref.sentenceRange=[end-s.length,end];
    const m=/^([!$])([A-Z0-9]{3,10},[^*\t]*)\*([0-9A-Fa-f]{2})$/.exec(s);
    if(!m)return add(ref,layout,origin,address,s.includes('*')?'Invalid envelope':'Checksum absent');
    if(xor(m[2])!==parseInt(m[3],16))return add(ref,layout,origin,address,'XOR mismatch');
    const f=m[2].split(','), len=f.length-1;
    const fmt=/^\$[A-Z]{2}[A-Z]{3}$/.test(address)&&!address.startsWith('$P') ? address.slice(-3) : '';
    const token=v=>v===undefined?'absent':!v?'blank':/^[A-Z]$/.test(v)?v:'other';
    // Name field positions without imposing a sensor model or validating their values.
    let note='';
    if(fmt==='RMC'){
      note='status '+token(f[2])+' · mode '+token(f[12])+' · nav '+token(f[13]);
      if(f[2]==='V')note+=' · void';
      if(f[12]==='S')note+=' · simulator';
    }else if(fmt==='GGA'){
      note='quality '+(/^\d$/.test(f[6])?f[6]:token(f[6]));
    }else if(fmt==='HSC'){
      note='field 5 '+token(f[5]);
    }else if(fmt==='TTM'){
      note='ID width '+(f[1]||'').length+' · name '+(f[11]?'present':token(f[11]))+' · UTC '+(f[14]?'present':token(f[14]));
    }else if(fmt==='THS'){
      note='mode '+token(f[2]);
    }else if(fmt==='HTD'){
      note='override '+token(f[1])+' · mode '+token(f[4])+' · field 14 '+token(f[14]);
    }else if(fmt==='RSA'||fmt==='ROR'){
      note='status 2 / 4 · '+token(f[2])+' / '+token(f[4]);
    }
    const blanks=[];
    for(let i=1;i<f.length&&i<=64;i++)if(f[i]==='')blanks.push(i);
    const shape=len+' fields'+(blanks.length?' · empty '+blanks.join(','):'')+(len>64?' · mask ends at 64':'');
    add(ref,layout,origin,address,'XOR OK',note,shape);
  }
  function split(a,z,packet,prefix){
    let line=0;
    for(let start=a,i=a;i<=z;i++){
      if(i<z && b[i]!==13 && b[i]!==10)continue;
      if(i!==z||start<i||!line) record(start,i,++line,packet,prefix);
      if(i<z&&b[i]===13&&i+1<z&&b[i+1]===10)i++;
      start=i+1;
    }
  }
  const cap=channelPcap(b,p=>{
    frames++;
    if(p.reason){excluded++;return add({packet:p.packet,range:[p.start,p.end],pcapSeconds:p.clock},'PCAP',{},'',p.reason);}
    udp++;
    const a=p.payloadStart,z=p.payloadEnd;
    const prefix=z-a>=6&&b[a]===85&&b[a+1]===100&&b[a+2]===80&&b[a+3]===98&&b[a+4]===67&&b[a+5]===0;
    split(a+(prefix?6:0),z,p,prefix);
  });
  if(!cap){
    if((b[0]===80&&b[1]===75&&b[2]===3&&b[3]===4)||b[0]===31&&b[1]===139)
      throw Error('Extract the archive locally and choose the log or PCAP inside.');
    if(b.includes(0))throw Error('Unknown binary or UTF-16 input. No text interpretation.');
    split(0,b.length,null,false);
  }
  const seen=new Map();
  for(const x of buckets.values()){
    if(x.state!=='XOR OK')continue;
    if(!seen.has(x.address))seen.set(x.address,new Set());
    seen.get(x.address).add(JSON.stringify([x.layout,x.origin]));
  }
  const shared=[...seen].filter(([,set])=>set.size>1).map(([address,set])=>({address,paths:set.size}));
  return {kind:cap?'Classic PCAP':'Log',bytes:b.length,frames,udp,rows,records,accepted,
    review:rows-accepted,excluded,shared,tagged,grouped,channels:channels.size,addresses:[...types].sort(),groups:[...buckets.values()]};
}
