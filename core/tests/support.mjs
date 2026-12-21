// Synthetic files and packets in memory. Nothing is transmitted.
import crypto from 'node:crypto';
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function file(name,s){
  const bytes=Buffer.from(s);return {name,bytes,sha256:hash(bytes)};
}
const msg=s=>'$'+s+'*'+[...s].reduce((a,x)=>a^x.charCodeAt(0),0).toString(16).toUpperCase().padStart(2,'0');
const head=msg('HEHDT,359.0,T'),other=msg('HEHDT,001.0,T');
function capture(...frames){
  const header=Buffer.alloc(24);header.writeUInt32LE(0xa1b23c4d);header.writeUInt16LE(2,4);header.writeUInt16LE(4,6);header.writeUInt32LE(65535,16);header.writeUInt32LE(1,20);
  return Buffer.concat([header,...frames.map(([sec,ns,src,text,dst=2000,addr=3])=>{
    const body=Buffer.from(text),b=Buffer.alloc(16+42+body.length);
    b.writeUInt32LE(sec);b.writeUInt32LE(ns,4);b.writeUInt32LE(b.length-16,8);b.writeUInt32LE(b.length-16,12);
    b.writeUInt16BE(2048,28);b[30]=0x45;b.writeUInt16BE(28+body.length,32);b[39]=17;
    b.set([192,0,2,addr,239,0,0,1],42);b.writeUInt16BE(src,50);b.writeUInt16BE(dst,52);b.writeUInt16BE(body.length+8,54);
    body.copy(b,58);return b;
  })]);
}

// Two headings over 120 s. Series 2 repeats series 1 with a delay of 600 ms.
export function delayedLog() {
  const rows=[];
  for(let i=0;i<120;i++)for(const [port,delay] of [[1,0],[2,600]])rows.push([i*1000+delay,port,i]);
  return Buffer.from(rows.map(([ms,port,i])=>new Date(Date.parse('2026-01-01T12:00:00Z')+ms).toISOString()+
    ' Heading COM'+port+': '+msg('HEHDT,'+(100+i*.13).toFixed(1)+',T')).join('\n'));
}
export {file,msg,head,capture};
