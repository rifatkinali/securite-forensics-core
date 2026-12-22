// Inventory real AIS logs and decode them with the core. One JSON row per line on stdout.
// Usage: node ais.mjs LOG
import { readFileSync } from 'node:fs';
import { auxiliary, channelScan } from '../core/src/index.mjs';

// The logs write "2016-03-31 00:00:01, !AIVDM,..." and one file "1490075479,!AIVDM,...".
// Rewrite only these prefixes to layouts the core reads.
const lines = readFileSync(process.argv[2], 'latin1').split('\n').filter(Boolean)
  .map(line => line.replace(/\r$/, '').replace(/^(\S+ \S+), /, '$1 ')
    .replace(/^(\d{10}),!/, (_, t) => new Date(t * 1000).toISOString() + ' !'));
const scan = { accepted: 0, review: 0 };
for (let i = 0; i < lines.length; i += 200000) {       // CI1 reads up to 250,000 records
  const part = channelScan(Buffer.from(lines.slice(i, i + 200000).join('\n') + '\n', 'latin1'));
  scan.accepted += part.accepted;
  scan.review += part.review;
}
const rows = lines.map(line => {
  const at = line.indexOf('!'), d = at < 0 ? undefined : auxiliary(line.slice(at));
  return d ? [d.type, d.mmsi, d.lat, d.lon, d.sog, d.cog, d.heading, d.sec] : null;
});
process.stdout.write(JSON.stringify({ scan, rows }));
