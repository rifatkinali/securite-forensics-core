# Scientific methods

[Overview](../README.md) · [Examples](../examples/README.md) · [Glossary](GLOSSARY.md) · [Limits](LIMITATIONS.md)

The core answers three different questions. What did the recorder observe? What does a supplied wiring plan declare? Which conclusions survive the stated assumptions? Keeping these questions separate prevents a matching value or a familiar device label from becoming an unsupported attribution.

## 1. Locate the record · CI1

[Capture](../core/src/capture/index.mjs) inventories recorded data and preserves byte locations. A comparison session uses one text log with UTC arrival stamps ending in Z or non-overlapping classic PCAP parts. A text observation also needs a recognised origin, such as the object and port in `Heading-A COM1:`. File order defines evidence identifiers. Content processing assigns continuity segments by recorded time.

Byte spans use zero-based half-open offsets. For a sentence span `[a,b)`, recover the original bytes with `bytes.subarray(a,b)`. File, packet and line references start at one. For PCAP, line numbers restart inside each packet payload. Use the file and packet identifiers with the line number. Preserve original line endings and the file order when resolving a reference.

## 2. Decode before filtering

[Sentence decoding](../core/src/protocols/sentence.mjs) and [comparison eligibility](../core/src/analysis/eligibility.mjs) are separate operations. A record can appear in the inventory yet supply no comparison value.

| Measurement | Eligible message families | Examples of exclusions |
|---|---|---|
| Position | RMC, GGA | Void RMC status, simulator mode, unsupported fix, invalid UTC or coordinates |
| True heading | HDT, THS | Missing true marker, invalid THS status, heading outside [0, 360) degrees |

The session checks the sentence checksum before selecting message families. A failed sentence checksum contributes to `reviewLines`. The MC1 `rejected` count covers only checksum-valid records. Among checksum-valid records, `eligible`, `rejected` and `otherHeaders` partition `xorValid`. The session groups rejections by reason and keeps the count and first and last references per reason. Calling `compareDecode` directly can also return a checksum error. A valid zero remains a measurement. RMC calendar checks do not supply PCAP timestamps.

## 3. Compare arrivals · MC1

[Series grouping](../core/src/mc1/report.mjs) uses message header, layout and observed origin. Optional pooling masks only the UDP source port in the grouping key. Original paths remain available to mapping and overlap checks.

1. Use recorded log or capture arrival time in integer nanoseconds. Start a new segment only when consecutive session timestamps differ by **more than 10 seconds**. Check packet times and parseable log arrivals before measurement eligibility. An intervening timestamp can bridge a gap even if its sentence fails the checksum.
2. Select two distinct series of the same quantity from the current view. Use an inclusive window of 1–5,000 ms.
3. Within the same segment, find each observation's unique nearest arrival in the other series. [Accept a pair](../core/src/mc1/matching.mjs) only when the choices are reciprocal and inside the window. Ties and ambiguous duplicate times prevent unique selection. No observation is reused. The rule does not maximise the number of pairs. For arrivals [0, 4] and [3, 7] ms in one segment and a 5 ms window, only 4 and 3 are mutual nearest neighbours, although two disjoint pairs fit the window.
4. Retain both evidence locations, the absolute arrival separation and the measurement difference. The field comparison excludes the header and checksum. The summary arrays for distance and absolute time difference give the minimum, median and maximum across accepted pairs. They are empty if no pairs qualify.

**Session gap example.** Suppose heading records arrive at 0 and 12 seconds. With no other timestamps, the second record begins a new segment. Add a line at 6 seconds with a valid arrival timestamp and a failed sentence checksum. MC1 now sees two 6-second steps and one segment. Only the two original heading observations remain eligible. The 10-second cutoff defines a session rule. Assess gaps in each feed separately.

For headings, let d be the absolute difference in degrees. The result is min(d, 360 − d). Thus 359° and 1° differ by 2°. For positions the [geometry implementation](../core/src/mc1/geometry.mjs) uses a spherical great-circle calculation with radius 6,371,000 m. It computes both the haversine and its complement to preserve resolution near antipodal points.

## 4. Evaluate time uncertainty · TU1

[Temporal analysis](../core/src/temporal/uncertainty.mjs) is a separate call. It never shifts MC1 arrivals. A matching window controls admission of pairs. A timing error bound describes an uncertainty scenario. A maximum sampling gap controls whether a crossing can be evaluated.

**Common events.** Provide at least two distinct event IDs observed once each on clocks A and B in the same order and segment.

For each pair let d = B − A in milliseconds. A proposed common offset must lie within every closed interval [d − E, d + E], where E is the supplied combined error bound per pair. The intersection runs from max(d) − E to min(d) + E. An empty intersection is inconsistent. The smallest compatible integer bound is ceil((max(d) − min(d)) / 2). This threshold describes sensitivity to an assumption. It does not measure clock accuracy. For changes between consecutive offsets, the reported range extends by 2E on either side because each offset carries its own bound E. These deterministic bounds carry no statistical confidence level. State the source of E independently of the offsets being tested. Use a null bound if no defensible estimate is available.

For example, offsets of 99 and 101 ms under E = 1 ms yield intervals [98, 100] and [100, 102] ms. Their intersection contains only 100 ms. The observed change is 2 ms and its range is [0, 4] ms. A zero change remains possible.

**Steering.** Select an inclusive line range, direction, signed threshold and maximum gap. For an upward crossing the previous value must be strictly below the level and the next value at or above it. Reverse the inequalities for a downward crossing. Each stream needs at least two observations and must meet the gap limit both between samples and at the selection edges.

For unique brackets [A₀, A₁] and [B₀, B₁], the recorded difference lies in [B₀ − A₁, B₁ − A₀]. Expand both ends once by the supplied error bound. A strictly positive interval puts A first. A strictly negative interval puts B first. Touching zero leaves the order unresolved. A null bound leaves the scenario unevaluated. The recorded interval still describes the selected observations. The local log analysis retains ambiguous crossings without automatically pairing them.

## 5. Resolve declarations · SM1 and SM2

[Mapping](../core/src/mapping/resolution.mjs) compares exact observed paths with operator-supplied rules and a separately supplied vessel alias. Validity includes the start and excludes the end. Check coverage across all eligible samples in each series, including unpaired observations. A rule matches the header, layout and original origin fields. The exported map is a session excerpt. Its digest identifies the complete supplied map. Partial or conflicting coverage cannot resolve a unique device.

The first map revision (`SECURITE-SM1/1`) distinguishes source devices and multiplexers. The second (`SECURITE-SM1/2`, called SM2 here) adds downstream receivers. A route inferred from these declarations depends on the accuracy and time coverage of the supplied plan.

**Coverage of the map.** The mapping report keeps only the rules that matched a path. [Coverage](../core/src/mapping/coverage.mjs) lists every declared rule as `observed`, `outside-only` or `no-eligible-observation`. It is available without a selected comparison, because a missing second sensor also leaves no second series to select. A rule without observations does not show that the device was absent or failed. The path may be silent, rejected, recorded elsewhere or declared incorrectly.

## 6. Assess independence · SI1

[Assessment](../core/src/si1/assessment.mjs) distinguishes repeated field strings, shared packets, paths and flows from declared devices, multiplexers and receivers. For SI1, a shared recording path compares layout and original origin fields without the message header. Two distinct series can therefore share a path. SI1 interprets repeated fields only for matching sentence formats. The paired counts depend on the matching window. The constant-lag search below does not. Runs count adjacent matched pairs within a segment and may span unpaired samples. SI1 reports reasons and leaves physical independence `unverified`. An inventory without a comparison returns no SI1 artifact. A selected comparison with zero matches still returns an assessment describing the absence of pair evidence.

**Repeats at a constant lag.** [The search](../core/src/si1/repeats.mjs) covers all eligible samples of both series and lags up to 5 seconds in either direction. Lag is arrival in B minus arrival in A. Candidate lags come from value changes only, because a constant value fits any lag. Each candidate is tested on every sample of the shorter series. Equal, different and unaligned samples are counted separately. Alignment never crosses a continuity segment.

| Reading | Rule |
|---|---|
| `sustained` | At least 20 comparable value changes, of which at least 95% match exactly |
| `partial` | At least 60 value changes in a row match exactly |
| `too-few-changes` | Fewer than 20 comparable value changes |
| `coincident` | Some strings match, below the limits above |
| `none` | No string recurs at a constant lag |
| `not-assessed` | The work limit was reached |
| `different-formats` | The sentence types differ |

The limits come from 1,240 simulated heading pairs in [criteria.mjs](../core/tests/criteria.mjs). Copies with jitter, 10% loss, thinning or 1% corruption matched in at least 96% of the changes. Independent sensors with 0.02° to 0.2° of noise matched in at most 65%, with runs up to 34. Two noise-free sensors that print coarse values can reach 100%. The search cannot separate that case from a copy. These figures describe simulated records. They are not a success rate on ships. In the [field checks](FIELD_CHECKS.md) the longest coincidental run was 47, between two heading sensors on one ship.

A `sustained` or `partial` result for two devices that the map declares as different is reported first as a contradiction. The map and the pairs stay unchanged.

The SI1 export identifies the exact MC1 export by digest and includes a map digest when available. See the [wire contract](../core/contracts/README.md) for units, limits and serialization.
