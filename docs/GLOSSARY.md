# Scientific glossary

[Overview](../README.md) · [Methods](METHODS.md) · [Limits](LIMITATIONS.md) · [Examples](../examples/README.md)

These definitions describe the scientific core's behaviour. Short labels such as MC1 identify project components. The [interface contract](../core/contracts/README.md) gives the exact input types and the [reproduction guide](REPRODUCTION.md) explains version labels.

## Records and measurements

| Term | Meaning in this repository |
|---|---|
| CI1 · capture inventory | The stage that locates records, assigns syntax and checksum states and preserves byte references. |
| PCAP | A packet capture file. The reader accepts classic PCAP and examines supported Ethernet, IPv4 and UDP traffic. |
| Sentence | A delimited navigation message within a text line or packet payload. A line may also contain an arrival stamp or source label. |
| XOR checksum | A check on sentence characters. A match cannot establish sender identity, measurement accuracy or authenticity. |
| Header and format | In `GPRMC`, `GP` is the talker prefix and `RMC` identifies the message format. A talker prefix alone cannot identify a physical instrument. |
| Position | Latitude and longitude, in that order, in degrees. Eligible RMC and GGA messages can provide positions. |
| True heading | Direction relative to true north in degrees from 0 inclusive to 360 exclusive. Eligible HDT and THS messages can provide headings. |
| Eligible observation | A record admitted for comparison after syntax, value, timing and origin checks. An eligible observation can remain unmatched. |
| Evidence reference | A file ID, line and, where applicable, packet number plus byte offsets. IDs start at one. Byte ranges include the start and exclude the end. |
| Fixture | A controlled test input or fixed expectation. The session's `fixture` flag is a caller declaration. It cannot verify how the bytes were produced. |

## Time and pairing

| Term | Meaning in this repository |
|---|---|
| Arrival timestamp | Time attached by the recorder or capture system. The measurement time encoded in the message may differ. |
| ISO Z | Project shorthand for a UTC timestamp ending in Z. MC1 text logs support up to nine fractional digits. The TU1 steering reader expects exactly three. |
| Series | Eligible samples grouped by header, layout and observed origin under the active grouping policy. Rebuild the inventory after changing that policy. |
| Pooling | Ignoring only the UDP source port for grouping. The original paths remain available for mapping and overlap analysis. |
| Continuity segment | A session-wide interval separated from the next by a gap greater than 10 seconds between recorded timestamps. Individual feeds may have longer gaps within one segment. |
| MC1 · measurement comparison | Comparison of two distinct series of the same quantity using recorded arrivals. |
| Matching window | Inclusive maximum absolute arrival difference for a candidate pair, from 1 to 5,000 ms. It does not represent clock accuracy. |
| Reciprocal unique nearest neighbours | Each sample must be the other's sole closest eligible arrival within the segment and window. A tie prevents selection. |
| Separation | Shortest circular angle in degrees for headings or spherical great-circle distance in metres for positions. |
| TU1 · temporal analysis | Separate analysis of common events or steering threshold crossings. The results leave MC1 timestamps unchanged. |
| Anchor | An event that the analyst explicitly identifies on clocks A and B. Its signed offset is B minus A in milliseconds. |
| Combined error bound E | Analyst-supplied limit on timing error for one difference. A null bound means unknown. Zero asserts no error under the scenario. |
| Compatible | All anchor intervals admit at least one common offset for the chosen bound. This does not prove synchronisation. |
| HTD and RSA | The steering example uses HTD for the order stream A and RSA for rudder feedback B. Their recorded separation alone cannot determine mechanical delay. |
| Crossing bracket | Interval between adjacent observations that straddle the chosen threshold in the requested direction. The crossing time within it remains unknown. |
| Scenario interval | Recorded difference interval expanded at both ends by E. If it includes zero, the order is unresolved under that scenario. |
| Maximum sampling gap | TU1 limit on sample steps and coverage at the selection edges. It is independent of both the MC1 matching window and the session gap threshold. |

## Sources and interpretation

| Term | Meaning in this repository |
|---|---|
| SM1 and SM2 · source mapping | Two revisions of operator-supplied wiring declarations. The schema identifiers are `SECURITE-SM1/1` and `SECURITE-SM1/2`. |
| Observed origin | Recorded labels and transport metadata, such as an object, port, UDP flow or source tag. |
| Path | Mapping includes header, layout and original origin. SI1 omits the header when checking shared paths, so different series may share a path. |
| Device | The declared source of a measurement, such as GNSS-1. A satellite receiver can occupy this source role. |
| Multiplexer | A declared intermediate component that can carry multiple inputs. |
| Receiver | A downstream destination in the SM2 plan, such as ECDIS-1 or VDR-1. Two destinations can receive data from one source device. |
| Map coverage | Whether the declarations match all eligible observations for the relevant paths during their stated validity interval, including unpaired samples. |
| Coverage report | Every declared rule with its count of eligible observations inside and outside the validity interval. |
| Constant-lag repeat | The same field strings in both series at one fixed arrival difference. It suggests forwarding or duplication and proves neither. |
| Value change | A different position or heading in consecutive samples of the tested series within one segment. |
| SI1 · source independence assessment | Descriptive evidence about field repetition, shared transport and declared roles. The reported physical independence status remains `unverified`. |
| Identical fields | Exact equality of the recorded field text after the header and before the checksum. Different formatting can change this result without changing the numerical value. |
| Unresolved | The available evidence or specified bound does not settle a particular question. A device declaration and a temporal order are separate questions. |
| Regression baseline | Previously recorded expected output used to detect behavioural changes. Its agreement with a new run cannot establish accuracy on real vessels. The [field checks](FIELD_CHECKS.md) are a separate test on ship recordings. |
| Digest | SHA-256 of a specific byte sequence. The map digest covers the full input, even when the exported report includes only a relevant excerpt. |
