import {compareSession} from './mc1/session.mjs';
import {compareView, compareReport} from './mc1/report.mjs';
import {sourceMapping} from './mapping/resolution.mjs';
import {sourceCoverage, coverageReport} from './mapping/coverage.mjs';
import {topologyIndex} from './mapping/observations.mjs';
import {independenceObservations} from './si1/observations.mjs';
import {independenceAssessment} from './si1/report.mjs';
import {repeatObservations} from './si1/repeats.mjs';
import {repeatAssessment} from './si1/reading.mjs';
import {tuReport} from './temporal/report.mjs';
import {steeringReview} from './temporal/steering.mjs';

export * from './capture/index.mjs';
export {decodeSentence} from './protocols/sentence.mjs';
export {parseRmc, auxiliary, envelope} from './protocols/nmea0183.mjs';
export {compareDecode, eligibility} from './analysis/eligibility.mjs';
export {tuAnchors, tuInterval} from './temporal/uncertainty.mjs';
export {matchingLimitNs} from './temporal/tolerances.mjs';
export {comparePairs} from './mc1/matching.mjs';
export {topologyEvidence} from './mapping/observations.mjs';
export {topologyRoutes} from './mapping/routes.mjs';
export {compareDeclarations} from './si1/declarations.mjs';
export {assessEvidence} from './si1/assessment.mjs';
export {compareSession, compareView, compareReport, sourceMapping, topologyIndex,
        sourceCoverage, coverageReport, independenceObservations, independenceAssessment,
        repeatObservations, repeatAssessment, tuReport, steeringReview};

export const contractVersion = '2.0.0';
const encode = value => new TextEncoder().encode(JSON.stringify(value) + '\n');
async function digest(bytes) {
  const raw = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(raw), b => b.toString(16).padStart(2,'0')).join('');
}
function snapshot(bytes) {
  if (!(bytes instanceof Uint8Array)) throw TypeError('Expected Uint8Array input.');
  return new Uint8Array(bytes);
}
async function artifact(value) {
  const bytes = encode(value);
  return {bytes, sha256:await digest(bytes)};
}

// A single call owns its input snapshots. No previous view or map is reused.
export async function analyzeSession({files, fixture=false, pool=false, selection=null, map=null}) {
  if (!Array.isArray(files) || !files.length || files.length>1024)
    throw Error('Choose 1 to 1,024 files from one session.');
  if (typeof fixture!=='boolean' || typeof pool!=='boolean') throw TypeError('Expected boolean flags.');
  const {left,right,windowMs} = selection ?? {};
  if (selection!==null && ![left,right,windowMs].every(Number.isInteger))
    throw TypeError('Expected integer series IDs and windowMs.');
  const vessel = map?.vessel;
  if (map!==null && (!map?.bytes?.byteLength || map.bytes.byteLength>1048576))
    throw Error('Choose a non-empty source map up to 1 MiB.');
  const declaration = map===null ? null : snapshot(map.bytes);
  let total=0;
  const inputs=files.map(({name,bytes})=>{
    total+=bytes.byteLength;
    if (total>128*1024*1024) throw Error('Use one session up to 128 MiB.');
    return {name,bytes:snapshot(bytes)};
  });
  for (const f of inputs) f.sha256=await digest(f.bytes);
  const view=compareView(compareSession(inputs,fixture),pool);
  const paths=topologyIndex(view);
  const mapSha256=declaration===null ? null : await digest(declaration);
  const mapped=declaration===null ? null : sourceMapping(view,declaration,mapSha256,vessel);
  const coverage=declaration===null ? null : sourceCoverage(view,declaration,mapSha256,vessel);
  const report=selection===null ? compareReport(view,null,null,null) : compareReport(view,left,right,windowMs);
  const observations=independenceObservations(view,report);
  // SI1/2 keeps every SI1/1 observation and declaration. The repeat search ignores windowMs.
  const base=independenceAssessment(view.summary,observations,mapped);
  const assessment=repeatAssessment(base,repeatObservations(view,report));
  const mc1=await artifact(mapped ? {...report,sourceMap:mapped} : report);
  const si1=assessment===null ? null : await artifact({...assessment,reportSha256:mc1.sha256});
  const mapCoverage=coverage===null ? null : await artifact(coverageReport(view.summary,mapped,coverage));
  return {view,paths,mapped,coverage,report,assessment,mc1,si1,mapCoverage};
}

// TU1 uses a separate evidence basis. Never adjust MC1 arrivals from this result.
export async function analyzeTiming({name,bytes},parameters) {
  if (bytes.byteLength>2097152) throw Error('Use an ASCII file up to 2 MiB.');
  const data=snapshot(bytes);
  const options={...parameters};
  const raw=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(data);
  const file={name,raw,sha256:await digest(data)};
  const report=tuReport([],null,options,file,steeringReview);
  return {report,tu1:await artifact(report)};
}
