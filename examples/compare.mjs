import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyzeSession } from '../core/src/index.mjs';

const read = name => readFileSync(new URL('../core/tests/fixtures/' + name, import.meta.url));
const name = 'example-mc1.txt';
const files = [{ name, bytes: read(name) }];
const map = { vessel: 'LAB-01', bytes: read('example-sm2.json') };

const inventory = await analyzeSession({ files, fixture: true });
assert.equal(inventory.si1, null);
for (const [i, group] of inventory.view.groups.entries()) {
  console.log('Series', i + 1, group.meta.kind, group.meta.header, group.data.length, 'samples');
}

// IDs 2 and 4 refer to this inventory only.
for (const [windowMs, expected] of [[100, 0], [500, 6]]) {
  const result = await analyzeSession({
    files, fixture: true, map, selection: { left: 2, right: 4, windowMs }
  });
  const count = result.report.comparison.matched;
  const device = result.assessment.declarations.device;
  const verdict = result.assessment.assessment.independence;
  assert.deepEqual([count, device, verdict], [expected, 'same', 'unverified']);
  console.log(windowMs + ' ms | ' + count + ' pairs | declared device ' + device +
              ' | independence ' + verdict);
}
