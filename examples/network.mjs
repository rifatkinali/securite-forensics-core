// Read three synthetic network captures of 40 minutes. In each of them the propulsion stops at 04:30:00.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { STOP, syntheticNetwork } from './control.mjs';
import { inspectNetwork } from '../tools/network.mjs';
import { renderNetwork } from '../tools/network-page.mjs';

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const folder = mkdtempSync(join(tmpdir(), 'securite-network-')), at = BigInt(STOP + 5) * 1000000000n, shown = process.argv[2]?.slice(2);
  try {
    for (const kind of ['stranger', 'console', 'fault']) {
      const path = join(folder, kind + '.pcap');
      writeFileSync(path, syntheticNetwork(kind));
      const data = inspectNetwork([path], { at }), before = data.commands.filter(c => c.start <= data.moment.t), stop = before.find(c => c.address === 1);
      assert.equal(data.reading, { stranger: 'new', console: 'new', fault: 'usual' }[kind]);
      assert.deepEqual(stop?.signs ?? [], { stranger: ['sender', 'target'], console: ['target'], fault: [] }[kind]);
      assert.deepEqual(data.silences.map(s => s.devices.length), kind === 'fault' ? [3] : []);
      if (shown === kind) process.stdout.write(renderNetwork(data));
      else if (!shown) console.log(`${kind} | ${stop ? `${stop.client} sent register 1 = ${stop.runs[0].value} to ${stop.server}, new: ${stop.signs.join(', ')}` : 'no unusual command'} | silent together: ${data.silences[0]?.devices.length ?? 0}`);
    }
  } finally { rmSync(folder, { recursive: true }); }
}
