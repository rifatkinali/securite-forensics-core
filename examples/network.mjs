// Read three synthetic network captures of 40 minutes with the log of the bridge and the list of the ship. In each of them the propulsion stops at 04:30:00.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { SHIP, STOP, syntheticBridge, syntheticNetwork } from './control.mjs';
import { inspectNetwork } from '../tools/network.mjs';
import { renderNetwork } from '../tools/network-page.mjs';
import { inspect } from '../tools/report.mjs';
import { readShip } from '../tools/ship.mjs';
import { combine } from '../tools/timeline.mjs';

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const folder = mkdtempSync(join(tmpdir(), 'securite-network-')), at = BigInt(STOP + 5) * 1000000000n, shown = process.argv[2]?.slice(2);
  try {
    for (const kind of ['stranger', 'console', 'fault']) {
      const path = join(folder, kind + '.pcap');
      writeFileSync(path, syntheticNetwork(kind));
      const data = inspectNetwork([path], { at, ship: readShip(SHIP) }), before = data.commands.filter(c => c.start <= data.moment.t), stop = before.find(c => c.address === 1);
      assert.equal(data.reading, { stranger: 'new', console: 'new', fault: 'usual' }[kind]);
      assert.deepEqual(stop?.signs ?? [], { stranger: ['sender', 'target'], console: ['target'], fault: [] }[kind]);
      assert.deepEqual(data.silences.map(s => s.devices.length), kind === 'fault' ? [3] : []);
      // The log of the bridge comes from another recorder, whose clock differs by about seven seconds.
      data.timeline = combine(data, await inspect([syntheticBridge(kind)]));
      const sender = data.ship.senders.find(s => s.address === stop?.client), shaft = data.timeline.rows.find(r => r.kind === 'rpm');
      // The stop and the first lower speed lie within the doubt of the two clocks, so no order is given. In the last story only the usual speed setting was sent.
      assert.deepEqual([sender?.status, shaft.command.why, shaft.command.switch.address, 'routine' in shaft.command, data.timeline.clock.kind], [{ stranger: 'unlisted', console: 'allowed' }[kind], 'order', kind === 'fault' ? 5 : 1, kind === 'fault', 'utc']);
      if (shown === kind) process.stdout.write(renderNetwork(data));
      else if (!shown) console.log(`${kind} | ${stop ? `${stop.client} sent register 1 = ${stop.runs[0].value} to ${stop.server}, new: ${stop.signs.join(', ')}` : 'no unusual command'} | on the list: ${sender ? (sender.status === 'allowed' ? 'yes' : 'no') : '-'} | shaft slows down ${shaft.command.routine ? 'with only a usual setting before' : 'at about the time of the command'} | silent together: ${data.silences[0]?.devices.length ?? 0}`);
    }
  } finally { rmSync(folder, { recursive: true }); }
}
