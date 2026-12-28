# Limitations and interpretation

[Overview](../README.md) · [Methods](METHODS.md) · [Glossary](GLOSSARY.md) · [Input contract](../core/contracts/README.md)

## What a result can support

| Result | Supported reading | What else to check |
|---|---|---|
| No pairs | No reciprocal, unique matches qualified for these series under the selected grouping and window. | Inspect exclusions, arrival gaps, repeated timestamps and group selection before inferring missing data. |
| Small position difference | Paired coordinates are close on the configured sphere. | Check arrival lag, datum, antenna position, precision and the application's required accuracy. |
| Large position difference | Two recorded positions diverge at the selected arrivals. | Check timing, forwarding, sensor status and raw bytes. The difference alone cannot establish a fault, interference or spoofing. |
| Repeated identical fields | Comparable field strings recur across the two series. | Check constant output and forwarding. Numerically equivalent text can also differ in formatting. |
| Repeat at a constant lag | One feed carries the text of the other with a fixed delay. | Check for forwarding or duplication. Very stable sensors with coarse output can produce the same pattern. |
| No repeat found | No exact text recurs at a constant lag up to 5 seconds. | Reformatted values, a drifting delay or a longer delay can hide a copy. HDT and THS are different formats, so a gyro heading that an INS repeats as THS is not found. Use the separate [relay search](RELAY.md) for that case. |
| Declared rule not observed | No eligible observation on that exact path in this session. | Check the declaration, the recording point and rejected messages before inferring a silent or failed device. |
| Different declared devices | The supplied plan names distinct devices. | Inspect upstream feeds, clocks, power and antennas. Shared dependencies may remain. |
| Compatible common offset | A constant offset satisfies the chosen event pairs and bound. | Check event identification and independent clock evidence. Compatibility cannot establish synchronization or drift behaviour. |
| A first | The full scenario interval for B minus A is positive. | Confirm the bound, threshold, direction and sampling coverage. Recorded order cannot identify physical delay or cause. |

## Input boundaries

- Session comparison supports one ISO Z text log or non-overlapping classic PCAP parts. The separate [import tools](IMPORT.md) convert five logger formats, PCAPNG, large PCAP captures and two layouts of FURUNO voyage data recorders and five of JRC and Danelec to these inputs. The FURUNO exports were checked with synthetic files only, and no sample of the packed layout was available. The [packet reader](../core/src/capture/pcap.mjs) handles Ethernet, up to two VLAN tags and unfragmented IPv4 UDP. It does not read PCAPNG itself, reassemble fragments or validate network checksums. Unsupported traffic may be skipped. Some devices put a header of their own before each sentence, and the core does not read such sentences from a capture.
- The [one-page report](REPORT.md) tells whether a rudder or the engine room followed an order only from the recorded messages. Without 30 s of them it gives no result. It cannot tell a slow sender from one that is often interrupted if nothing is sent meanwhile. The direction of a thruster and the heading reference of an autopilot are shown as recorded, because their fields were not checked against the standard.
- The [report on control commands](NETWORK.md) reads Modbus TCP and the [S7 messages](NETWORK.md#siemens-s7) of Siemens controllers and was not checked on a capture from a ship. Newer Siemens controllers use another protocol, which is counted and not read. No real capture with a value written by S7 was available. A [check with an attacker](ATTACK_CHECK.md) used three recordings of one laboratory, which is not a rate of detection. It cannot tell an attack from service work or from the usual crew. The list of the ship is used as given. The common time line was checked with synthetic recordings only, and it gives no order of events when the clocks cannot be compared.
- Comparison is limited to the message families in [Methods](METHODS.md). An inventoried sentence may be ineligible. Presence of an AIS report in a fixture does not imply an AIS comparison capability.
- The first applicable limit stops processing. See the table below and the [API contract](../core/contracts/README.md).
- MC1 stores arrival timestamps as integer nanoseconds. TU1 takes millisecond inputs. Timestamp precision does not establish clock accuracy. UTC labels alone cannot establish a common time base.
- Continuity is defined across the session. A gap in one feed may go unnoticed by the session gap detector while another feed continues. Check per-series coverage before interpreting an uninterrupted segment. The one-page report lists the gaps of each series.
- The supplied research interfaces operate on stored data. The historical HTML application, casebook, incident-specific extension and third-party research datasets are outside this repository.

### Capacity by processing stage

| Stage | Limit | Scope |
|---|---|---|
| Session input | 1–1,024 files, 32 MiB per file, 128 MiB total | One text log or a set of PCAP parts |
| CI1 inventory | 250,000 records and 2,048 inventory groups | Per file |
| MC1 session | 500,000 inventory records and **100,000 eligible observations** | Across all files and series combined |
| Grouped view | 8,192 series | One view |
| Direct low-level `comparePairs` call | 250,000 samples per array | The session API applies its own lower limit first |
| Map or timing input | 1 MiB for the map, 2 MiB for an ASCII timing file | Per input |

## Reporting a result

Report matched and unmatched counts for each series. State how many observations were excluded and why. A median computed over matched pairs describes that subset only. Splitting a recording to meet input limits can change the set of available neighbours. Record any split points and compare coverage before interpreting the results.

Record the input digests and file order, measurement kind, grouping policy, series IDs, window, exclusions and map revision. For TU1 include the clock basis, error bound and how it was obtained. Distinguish observations from operator declarations and explain plausible alternatives.

A digest checks byte equality against a reference. It cannot authenticate an original recorder, establish custody or prove that the recording was complete. The synthetic tests exercise defined cases. The [field checks](FIELD_CHECKS.md) confirm the calculations on recordings from five research vessels and a short log of a merchant ship. Later checks read 12 hours of a voyage data recorder and one recording of a collision. On the first merchant ship three headings agreed, most likely because they share one gyro. In one published spoofing test two receivers agreed within a metre while both were 244 km from their true position. When known errors were added to ship recordings, an error shared by both sensors was never visible, and about one in five untouched windows also left the normal range. None of these tests provides an estimate of field accuracy, error prevalence or suitability for live navigation.
