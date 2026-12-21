# SECURITE Forensics · Scientific Core

Offline analysis of recorded navigation data. The core is part of the SECURITE Forensics repository and shares its [Apache License 2.0](../LICENSE). It is not published to npm. No network service, npm installation, external recordings or research repository is required to run these checks.

## Verify before use

Use Node.js 22 or later and Python 3.12. This version was checked on Windows with Node.js 24.16.0 and Python 3.14.5, and on Linux with Node.js 22.24.0 and Python 3.12.3. Run in this directory. Keep new reports, notes and generated files outside it.

~~~sh
node tests/contracts.mjs
node tests/repeats.mjs
node tests/coverage.mjs
node tests/assessment.mjs
node tests/criteria.mjs
python3 -IB tools/generate.py
~~~

The first command verifies the raw bytes of every listed file and rejects unexpected files before loading the scientific modules. It then exercises eight pinned MC1/SI1 export pairs, the seven earlier SI1/1 digests, map coverage, a pooled PCAP, TU1 timing, input validation and snapshot isolation. The next four check the repeat search, map coverage, the reading of repeats and the basis of its limits. The last command regenerates five inputs in memory and compares them with both the manifest and the stored bytes. The frozen browser digest expectations are independent test results. They are never regenerated from the code under test.

For a separate copy of the synthetic inputs choose a new, non-existing directory.

~~~sh
python3 -IB tools/generate.py --output ../synthetic-replay
~~~

The verifier ignores only the repository's root .git entry. It does not authenticate itself or the manifest. Compare the SHA-256 of SHA256SUMS with a separately trusted record before relying on a received copy. Preserve .gitattributes from the first checkout. Do not normalise fixture bytes.

## Analyze a synthetic recording

From an ES module in this directory or with Node in module mode, after verification, run the following example.

~~~js
import {readFileSync} from 'node:fs';
import {analyzeSession} from './src/index.mjs';

const read = name => readFileSync('tests/fixtures/' + name);
const result = await analyzeSession({
  files: [{name:'example-mc1.txt', bytes:read('example-mc1.txt')}],
  fixture: true,
  selection: {left:2, right:4, windowMs:500},
  map: {bytes:read('example-sm2.json'), vessel:'LAB-01'}
});
console.log(result.report.comparison.matched,
            result.assessment.declarations.device,
            result.assessment.assessment.independence);
~~~

Expected output is `6 same unverified`. Identical field strings and declared wiring do not establish physical independence. The caller must preserve original files and invalidate stale results when selection or grouping changes. Do not disclose real maps, report bytes or file names without review.

See the [interface contract](contracts/README.md) for inputs, units, selection and timing. [Fixture provenance](tests/README.md) explains what is synthetic. The historical casebook, case-specific analysis, archived HTML, private QA and third-party source tables are not included.
