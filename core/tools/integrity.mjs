// Check raw bytes before loading engine modules or parsing evidence fixtures.
import {readFileSync, lstatSync, readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';

const root=fileURLToPath(new URL('../',import.meta.url));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const manifest=join(root,'SHA256SUMS');
if(!lstatSync(manifest).isFile())throw Error('Missing regular manifest');
const bytes=readFileSync(manifest);
const lines=bytes.toString('utf8').split('\n');
if(lines.pop()!==''||!lines.length)throw Error('Malformed SHA256SUMS');
const pinned=new Map();
for(const line of lines){
  const m=/^([a-f0-9]{64})  ([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*)$/.exec(line);
  if(!m||m[2].split('/').some(part=>part==='.'||part==='..')||pinned.has(m[2]))
    throw Error('Invalid manifest entry');
  pinned.set(m[2],m[1]);
}
function inspect(prefix=''){
  for(const name of readdirSync(join(root,prefix))){
    const key=prefix+name;
    if(key==='SHA256SUMS'||key==='.git')continue;
    const path=join(root,key),stat=lstatSync(path);
    if(stat.isDirectory()){inspect(key+'/');continue}
    if(!stat.isFile()||!pinned.has(key))throw Error('Unexpected file: '+key);
    if(hash(readFileSync(path))!==pinned.get(key))throw Error('Digest mismatch: '+key);
    pinned.delete(key);
  }
}
inspect();
if(pinned.size)throw Error('Missing file: '+pinned.keys().next().value);
console.log('Verified',lines.length,'files. Manifest SHA-256',hash(bytes));
