import {tuRequire,tuInt} from './guards.mjs';
import {validateGap,requireCoverage} from './tolerances.mjs';

export function readAnchors(raw) {
  if (typeof raw !== 'string') throw Error('Expected ASCII CSV text.');
  const lines = raw.split(/\r?\n/, 2003);
  if (lines[lines.length - 1] === '') lines.pop();
  if (lines[0] !== 'event_id,clock,ms,segment') {
    throw Error('Expected header event_id,clock,ms,segment.');
  }
  if (lines.length > 2001) throw Error('At most 2000 data rows are allowed.');
  const clocks = {A: new Map(), B: new Map()};
  const last = {A: -1, B: -1};
  const token = /^[A-Za-z0-9_-]{1,40}$/;
  let segment;
  for (let i = 1; i < lines.length; i++) {
    const fields = lines[i].split(',', 5);
    const [id, clock, stamp, part] = fields;
    const line = i + 1;
    if (fields.length !== 4 || !token.test(id) || !token.test(part) ||
        (clock !== 'A' && clock !== 'B') || !/^[0-9]+$/.test(stamp) ||
        Number(stamp) > 86400000) {
      throw Error('Invalid anchor row at line ' + line + '.');
    }
    if (segment === undefined) segment = part;
    if (part !== segment) throw Error('Segment changed at line ' + line + '.');
    if (clocks[clock].has(id)) throw Error('Duplicate event at line ' + line + '.');
    const ms = Number(stamp);
    if (ms <= last[clock]) throw Error('Clock did not advance at line ' + line + '.');
    last[clock] = ms;
    clocks[clock].set(id, {ms, line});
  }
  const {A, B} = clocks;
  if (A.size !== B.size) throw Error('Unmatched events across clocks.');
  if (A.size < 2) throw Error('At least two event pairs are required.');

  const pairs = [];
  let min = Infinity, max = -Infinity, previousB = -1;
  for (const [id, a] of A) {
    const b = B.get(id);
    if (!b) throw Error('No matching event for line ' + a.line + '.');
    if (b.ms <= previousB) throw Error('Event order differs across clocks.');
    previousB = b.ms;
    const deltaMs = b.ms - a.ms;
    min = Math.min(min, deltaMs);
    max = Math.max(max, deltaMs);
    pairs.push({id, aMs: a.ms, bMs: b.ms, deltaMs, lineA: a.line, lineB: b.line});
  }
  return {pairs, min, max, segment};
}

// Inject the pinned UTC steering parser. Preserve original lines and byte ranges.
export function tuLog(f,p,steeringReview){
 tuRequire(tuInt(p.first,1,5000)&&tuInt(p.last,p.first+1,5000),'Select a valid inclusive line range.')
 tuRequire([1,-1].includes(p.direction)&&Number.isFinite(p.level)&&Math.abs(p.level)<=90,'Use a signed angle in ±90 degrees and choose a direction.')
 validateGap(p)
 const sr=steeringReview([f])
 tuRequire(!sr.stop&&sr.clocks.length===1&&sr.clocks[0]==='UTC','One ordered UTC log is required.')
 tuRequire(sr.rows.length>=p.last,'Last line exceeds file length.')
 const senders={},points={HTD:[],RSA:[]}
 for(const r of sr.rows){
  const k=r.kind
  tuRequire(!r.issue&&r.time&&['HTD','RSA'].includes(k),'Expected valid UTC HTD and RSA only. Check line '+r.line+'.')
  const sender=r.body.slice(1,6)
  tuRequire(!senders[k]||senders[k]===sender,'Sender label changed in '+k+'.')
  senders[k]=sender
  const t=Date.parse(r.time+'Z')
  tuRequire(Number.isSafeInteger(t)&&(!points[k].length||t>points[k].at(-1).t),'Non-increasing time at line '+r.line+'.')
  points[k].push({t,v:r.value,line:r.line,start:r.start,end:r.end})
 }
 const stream=k=>({name:k,points:points[k].filter(x=>x.line>=p.first&&x.line<=p.last),level:p.level,direction:p.direction})
 const a=stream('HTD'),b=stream('RSA')
 const begin=Date.parse(sr.rows[p.first-1].time+'Z'),end=Date.parse(sr.rows[p.last-1].time+'Z')
 for(const s of [a,b]){
  requireCoverage(s,begin,end,p)
 }
 return {a,b,maxGapMs:p.maxGapMs,selectionMs:0,senders}
}
