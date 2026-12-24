# Working with the examples

[Overview](../README.md) · [Glossary](../docs/GLOSSARY.md) · [Methods](../docs/METHODS.md) · [API](../core/contracts/README.md)

Run `node core/tests/contracts.mjs` first from the repository root. Each example reads synthetic inputs or constructs a small table in memory. The scripts print results, check expected values and write no reports.

## 1. Inventory before comparison

Run [compare.mjs](compare.mjs) with `node examples/compare.mjs`. The first call omits a selection. This returns a series inventory and no independence assessment.

~~~text
Series 1 heading HEHDT 32 samples
Series 2 position GPRMC 6 samples
Series 3 heading HEHDT 32 samples
Series 4 position GNRMC 6 samples
~~~

The example selects series 2 and 4 from that view. At 100 ms there are no pairs. At 500 ms there are six. Both paths resolve to the source device GNSS-1 in the synthetic map. In a separate copy, replace the two window and count pairs with `[[111, 0], [112, 6]]` to test the inclusive cutoff. The API example below omits the map. Its device declaration becomes unresolved. The recorded arrivals are unchanged.

For a minimal API call, start `node --input-type=module` with the following code on standard input from the repository root, or use an ES module saved at the root.

~~~js
import { readFileSync } from 'node:fs';
import { analyzeSession } from './core/src/index.mjs';

const name = 'example-mc1.txt';
const bytes = readFileSync('core/tests/fixtures/' + name);
const input = { files: [{ name, bytes }], fixture: true };
const inventory = await analyzeSession(input);
console.table(inventory.view.summary.series.map(({ id, kind, header }) => ({ id, kind, header })));
const result = await analyzeSession({
  ...input, selection: { left: 2, right: 4, windowMs: 500 }
});
console.log(result.report.comparison.matched, result.assessment.declarations.device);
~~~

Expected last line without a map is `6 unresolved`. For a new recording, inspect the inventory before choosing IDs. Set `fixture` according to the actual input. The flag records a caller assertion.

## 2. Trace a position difference to the packets

Run [packets.mjs](packets.mjs) with `node examples/packets.mjs`. It uses the synthetic classic PCAP and groups records while ignoring the UDP source port.

~~~text
51 pairs | arrival separation 55 ms
Packets 47 and 48 | 0.0 m
Packets 49 and 50 | 419.9 m
~~~

The generator shifts one stream at the 25th observation. The 419.9 m value compares the positions carried in packets 49 and 50. It cannot tell us how far a vessel travelled between packets 48 and 49.

## 3. Check a common clock offset

Run [anchors.mjs](anchors.mjs) with `node examples/anchors.mjs`. Events p and q give B minus A differences of 99 and 101 ms. An unknown bound yields `unknown`. A zero bound yields `inconsistent`. At 1 ms the two ranges meet at 100 ms, yielding `compatible`. The bound is supplied for the experiment. The data alone do not justify adopting it.

## 4. Test the boundary of an ordering claim

Run [timing.mjs](timing.mjs) with `node examples/timing.mjs`. It selects lines 1–18 of the steering example and examines an upward crossing of 6 degrees.

~~~text
Bound unknown | recorded 1010..3010 ms | order not assessed
Bound 1009 | recorded 1010..3010 ms | order a-first
Bound 1010 | recorded 1010..3010 ms | order unresolved
~~~

The script prints `not assessed` when the scenario bound is unknown. The recorded interval is still positive. At 1,010 ms of uncertainty the scenario interval becomes [0, 4020] ms. The direction can no longer be resolved even though the recorded interval is unchanged.

## 5. Find a delayed copy

Run [repeats.mjs](repeats.mjs) with `node examples/repeats.mjs`. Series 2 carries the same headings as series 1, 600 ms later.

~~~text
119 pairs | 0 identical field strings
Lag 600 ms | 119 of 119 value changes match | sustained
~~~

At one message per second, each heading in series 2 is closer to the next heading in series 1 than to its own original. The paired count therefore shows no identical text. The repeat search tests constant lags up to 5 seconds and ignores the window. A repeated feed is a reason to check for forwarding. Physical independence stays `unverified`.

## 6. Find a copy in another sentence type

Run [relay.mjs](relay.mjs) with `node examples/relay.mjs`. The INS sends each heading of gyro 1 again as THS. Gyro 2 measures the same turn with its own small errors.

~~~text
INS | 251 of 251 value changes match gyro 1 | repeats
GYRO2 | 78 of 256 value changes match gyro 1 | not-found
~~~

The search of the previous example cannot compare HDT with THS. The separate [relay search](../docs/RELAY.md) compares the values. The script also checks that the [figure](../docs/figures/relay.svg) in the overview shows these records. `node examples/relay.mjs --svg` prints the figure.

## 7. See what a recording holds

Run [report.mjs](report.mjs) with `node examples/report.mjs`. It builds twenty synthetic minutes with several planned faults and reads them back.

~~~text
GPS1 | silent for 46 s from 02:04:59
GPS1 and GPS2 | typically 1.8 m, at most 360 m at 02:15:39
GYRO1 and GYRO2 | at most 4.4 degrees at 02:16:32 | not-found
GYRO1 and ECDIS | repeats
~~~

`node examples/report.mjs --html` prints the [one-page report](../docs/REPORT.md) of the same record.

`node examples/report.mjs --accident` prints the report of a [synthetic grounding](accident.mjs) with [the minutes around it](../docs/REPORT.md#what-changed).

## 8. See what came before a stop

Run [network.mjs](network.mjs) with `node examples/network.mjs`. It [builds](control.mjs) three captures of a control network, a log of the bridge from another recorder and a [list of the ship](../docs/NETWORK.md#the-list-of-the-ship). In each of them the propulsion stops at 04:30:00.

~~~text
stranger | 10.10.0.77 sent register 1 = 0 to 10.10.0.11, new: sender, target | on the list: no | shaft slows down at about the time of the command | silent together: 0
console | 10.10.0.2 sent register 1 = 0 to 10.10.0.11, new: target | on the list: yes | shaft slows down at about the time of the command | silent together: 0
fault | no unusual command | on the list: - | shaft slows down with only a usual setting before | silent together: 3
~~~

In the first an unknown computer sends the stop. It and the first lower speed of the shaft lie within the doubt of the two clocks, so the report does not say which came first. In the second the usual computer sends it for the first time. In the third only the usual speed setting is seen and three devices fall silent at once. `node examples/network.mjs --stranger` prints the [report](../docs/NETWORK.md) of the first one. Use `--console` or `--fault` for the others.

## Preserve results

Use `result.mc1.bytes` and, when present, `result.si1.bytes` and `result.mapCoverage.bytes` for exact exports. Timing results provide `tu1.bytes`. Keep the matching `sha256` values and the original inputs together in a separate evidence location. Reformatting JSON changes its digest. The in-memory view contains BigInt values and cannot be directly serialized with ordinary JSON.stringify.
