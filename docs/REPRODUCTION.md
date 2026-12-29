# Reproducing the checks

[Overview](../README.md) · [Glossary](GLOSSARY.md) · [Fixture descriptions](../core/tests/README.md) · [Examples](../examples/README.md)

## Environment and commands

Use Node.js 22 or later for the ES modules. Python is needed only to regenerate fixtures. Use Python 3.12 to match the tested series. This version was checked on Windows with Node.js 24.16.0 and Python 3.14.5, and on Linux with Node.js 22.24.0 and Python 3.12.3. No npm or pip installation is required.

Run from the repository root. If your Python 3 launcher is named `python`, substitute it for `python3`.

~~~sh
node core/tools/integrity.mjs
node core/tests/contracts.mjs
node core/tests/repeats.mjs
node core/tests/coverage.mjs
node core/tests/assessment.mjs
node core/tests/criteria.mjs
python3 -IB core/tools/generate.py
node examples/compare.mjs
node examples/repeats.mjs
node examples/relay.mjs
node examples/report.mjs
node examples/network.mjs
node examples/packets.mjs
node examples/anchors.mjs
node examples/timing.mjs
node tools/test.mjs
node tools/test-capture.mjs
node tools/test-vdr.mjs
node tools/test-vdr-raw.mjs
node tools/test-relay.mjs
node tools/test-report.mjs
node tools/test-clock.mjs
node tools/test-events.mjs
node tools/test-network.mjs
node tools/test-s7.mjs
node tools/test-timeline.mjs
node web/test.mjs
~~~

| Check | Expected evidence |
|---|---|
| Integrity | 51 files verified, plus the manifest itself for 52 core files |
| Contracts | Eight MC1/SI1 report pairs, seven unchanged SI1/1 digests, 51 pooled packet pairs, temporal checks and input isolation pass |
| Repeats, coverage, assessment | Delays, thinning, gaps, map rules and the limits of each reading pass |
| Criteria | Copies stay at or above 0.95 and simulated independent sensors below 0.8 |
| Generation | Five input names and matching SHA-256 values |
| Examples | Assertions pass and the [worked results](../examples/README.md) appear |
| Log import | Five logger formats, including local times with a space or T after the date, time zones, set-aside lines, division and refusals pass |
| Capture import | PCAPNG and classic PCAP, byte orders, clock units, sections, interfaces, device headers, set-aside packets and refusals pass |
| Recorder import | Packed blocks, advice, names, places, date order, digests, missing blocks, set-aside lines and refusals pass on synthetic files |
| JRC and Danelec import | Five layouts, names, places, clocks, divided messages, damaged records and periods, order and refusals pass on synthetic files |
| Clock check | Offsets, midnight, drift, sudden changes, time zone and counter overflow pass on synthetic records |
| Changes | Rudder, steering, engine, alarms, orders and answers, the minutes around a moment, waves and pauses pass on synthetic records |
| Network commands | Requests, answers, divided and missing packets, new senders and values, silent devices, searches, link layers and refusals pass on synthetic captures |
| Siemens S7 commands | Writes, stops, services, loading of blocks, clock and test functions, refusals, places, other protocols on the port and divided messages pass on synthetic captures |
| Time line | The list of the ship, work records, time servers, clocks, orders and commands before a change, signs and refusals pass on synthetic recordings |
| Browser page | The page and the tools agree on synthetic files, and `docs/index.html` is built from the present sources |
| Relay search | Repeats across HDT and THS are found, separate instruments are not, and undecided cases are named |
| Report | Interruptions, largest differences, unusable messages, empty recordings and refusals pass |

The core manifest digest for this version is `346938675f27c1df6a56b592f69af46620bc29f81ce5f3a8992b28e668c912d0`. The verifier checks files inside `core/` only. It cannot authenticate itself. Obtain an independently trusted digest before relying on a received copy. The example scripts and this documentation are outside the frozen core.

## Relation to earlier exports

Earlier versions were not published. The contract version is 2.0.0 because required fields changed after 0.9.22. MC1, SM1 and TU1 exports keep their format. The SI1 export is now `SECURITE-SI1/2` and adds the repeat search. A supplied map also yields `SECURITE-SM1-COVERAGE/1`. The functions behind SI1/1 are unchanged, and the contract test still reproduces the seven original SI1/1 digests from them.

## Version labels in exports

The tools, the reports and the page have the version in [CITATION.cff](../CITATION.cff). Every report prints it. The core keeps its own label, because it is a frozen snapshot.

The core is 0.9.23-lab and the API contract is 2.0.0. The original report labels are preserved for byte comparison. Expect MC1 `build` to read `0.9.19-lab`, SI1 and coverage `build` to read `0.9.23-lab` and TU1 `version` to read `0.9.17-lab`. Record the manifest digest alongside these labels.

## What is frozen

The [generator](../core/tools/generate.py) builds five synthetic inputs in memory. It constructs positions, headings, steering feedback, two wiring plans and packet frames from code. It reads the manifest to compare digests. It needs no external recordings. For a separate replay, use a new directory outside the repository.

~~~sh
python3 -IB core/tools/generate.py --output ../synthetic-replay
~~~

The [browser record](../core/tests/fixtures/browser.json) is a sixth file containing expected results from the 0.9.22 reference. A [second record](../core/tests/fixtures/browser-0.9.23.json) holds the 0.9.23 expectations, read from the exports of the original HTML in Chromium. It repeats the seven selections and adds a delayed copy. The generator produces neither record. The Node contract test compares the report digests in each selection. Expected counts in order are 31, 31, 6, 0, 6, 6 and 31. The check does not launch a browser or re-run the historical application. Matching the frozen bytes supports regression equivalence on these inputs. It cannot establish real-world accuracy. The [field checks](FIELD_CHECKS.md) use ship recordings and need a separate download.

## Timing input checklist

For anchors use `event_id,clock,ms,segment` with at most 2,000 data rows, clock A or B and strictly increasing integer milliseconds per clock from 0 through 86,400,000. IDs and segment names use 1–40 letters from the ASCII alphabet, digits, underscores or hyphens.

For steering use one ordered UTC log with at most 5,000 lines. Use exactly three fractional digits and a space before the sentence, as in the first line of [the steering example](../core/tests/fixtures/observer-fast.txt). Only valid HTD and RSA rows with consistent sender labels per message type are accepted. The parser validates the whole file before applying the inclusive line selection. An invalid row after the selection can invalidate the input.

## If a check fails

1. Verify the working directory and runtime versions. For an unexpected file, inspect the reported location and keep generated files outside `core/`.
2. Check for altered line endings or missing dotfiles. Preserve both levels of .gitattributes. Fixture bytes determine offsets and report digests.
3. Compare with a clean copy of the same snapshot. Do not regenerate the manifest or replace expected results to make a failure disappear.
4. Record the command, versions, affected synthetic fixture and first discrepancy. Exclude real recordings, identifying details and local paths from shared reports.
