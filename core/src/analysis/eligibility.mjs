import {decodeSentence} from '../protocols/sentence.mjs';

// Comparison eligibility for the fields actually compared. CI1 retains all
// inventory records. The matching clock is supplied outside this function.
export function compareDecode(sentence) {
  return eligibility(decodeSentence(sentence));
}

// Input is a decoder result. Out-of-scope records stay null even on bad XOR.
export function eligibility(record) {
  if (!record || record.delimiter !== '$') return null;
  const {header, body, fields: f, error} = record;
  const match = /^(?!P)[A-Z]{2}(RMC|GGA|HDT|THS)$/.exec(header);
  if (!match) return null;
  const type = match[1];
  const kind = type === 'RMC' || type === 'GGA' ? 'position' : 'heading';
  const skip = reason => ({header, kind, body, v: null, reason});
  const use = v => ({header, kind, body, v, reason: ''});

  if (error) return skip(error);

  if (kind === 'heading') {
    if (f.length !== 3) return skip('Heading field count');
    if (type === 'HDT' && f[2] !== 'T') return skip('HDT true marker missing');
    if (type === 'THS' && f[2] !== 'A') {
      if (f[2] === 'S') return skip('THS simulator');
      if (f[2] === 'V') return skip('THS invalid status');
      return skip('THS mode unsupported');
    }
    if (!/^\d{1,3}(?:\.\d{1,9})?$/.test(f[1]) || Number(f[1]) >= 360)
      return skip('Invalid true heading');
    return use(Number(f[1]));
  }

  if (type === 'RMC') {
    if (f[2] === 'V') return skip('RMC void');
    if (f[2] !== 'A') return skip('RMC status missing or unknown');
    if (f.length < 12 || f.length > 14) return skip('RMC field count');
    // No mode field is allowed for older RMC. A supplied blank field is
    // treated as unresolved. S in field 12 and S in field 13 differ.
    if (f[12] === 'S') return skip('RMC simulator');
    if (f[12] === 'N') return skip('RMC invalid mode');
    if (f.length >= 13 && !/^[ADFRP]$/.test(f[12])) return skip('RMC mode unsupported');
    if (f.length === 14 && f[13] !== 'S') return skip('RMC navigation status not safe or unknown');
    if (!/^\d{6}$/.test(f[9])) return skip('Invalid RMC date');
    const day = Number(f[9].slice(0, 2)), month = Number(f[9].slice(2, 4));
    const yy = Number(f[9].slice(4));
    // Only for checking the calendar date. Never assign the RMC date to PCAP.
    const year = yy + (yy < 80 ? 2000 : 1900);
    if (month < 1 || month > 12 || day < 1 ||
        day > new Date(Date.UTC(year, month, 0)).getUTCDate())
      return skip('Invalid RMC date');
  } else {
    if (f[6] === '0') return skip('GGA no fix');
    if (f[6] === '8') return skip('GGA simulator');
    if (!/^[1-5]$/.test(f[6])) return skip('GGA fix missing or unsupported');
    if (f.length !== 15) return skip('GGA field count');
  }
  if (!/^(?:[01]\d|2[0-3])[0-5]\d[0-5]\d(?:\.\d{1,9})?$/.test(f[1]))
    return skip('Invalid or unsupported UTC field');

  function degrees(text, hemi, lat) {
    const pattern = lat ? /^\d{4}(?:\.\d{1,9})?$/ : /^\d{5}(?:\.\d{1,9})?$/;
    if (!pattern.test(text) || !(lat ? /^[NS]$/ : /^[EW]$/).test(hemi)) return null;
    const size = lat ? 2 : 3, limit = lat ? 90 : 180;
    const d = Number(text.slice(0, size)), minutes = Number(text.slice(size));
    if (minutes >= 60 || d > limit || (d === limit && minutes !== 0)) return null;
    const value = d + minutes / 60;
    return value === 0 || hemi === 'N' || hemi === 'E' ? value : -value;
  }
  const i = type === 'RMC' ? 3 : 2;
  const lat = degrees(f[i], f[i + 1], true), lon = degrees(f[i + 2], f[i + 3], false);
  if (lat === null || lon === null) return skip('Invalid or missing coordinates');
  return use([lat, lon]);
}
