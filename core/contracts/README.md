# Interface contract 2.0.0

[Machine-readable contract](v2.json) lists ordered public keys, wire identifiers, units and limits. [Contract tests](../tests/contracts.mjs) check these keys and frozen export digests. Additional wire keys require review. A breaking change to input semantics, units, wire order or required fields requires a new major contract. This internal version is independent of historical build markers in evidence exports.

## Session API

`await analyzeSession({files, fixture=false, pool=false, selection=null, map=null})` operates on one analyst-selected session.

| Input | Contract |
|---|---|
| files | Array of 1–1024 objects with string name and Uint8Array bytes, at most 128 MiB in total. CI1 retains its 32 MiB per-file limit. One ISO Z text log or time-ordered, non-overlapping classic PCAP parts. Original file order determines evidence IDs. |
| fixture | Boolean identifying synthetic input, supplied by the caller. |
| pool | Boolean. True masks only the UDP source port for grouping. The original path remains available for mapping and overlap analysis. |
| selection | Null for inventory. Otherwise use distinct one-based integer left and right series IDs of the same measurement kind and integer windowMs from 1 to 5000 inclusive. IDs belong to the current view. |
| map | Null or an object with original Uint8Array bytes and an independently supplied vessel alias. UTF-8 SM1/1 or SM1/2 JSON, up to 1 MiB. |

Both high-level APIs snapshot input bytes before awaiting SHA-256. Failure rejects the promise. No previous session is reused. Treat returned views as read-only. Keep raw evidence separately and invalidate superseded results in the host UI.

| Boundary | Preserved meaning |
|---|---|
| Capture → decoding | Original byte offsets are zero-based half-open ranges. MC1 file, line and packet references start at one. Protocol eligibility returns null outside scope or a first exclusion reason for an in-scope rejection. Zero is a valid observation. |
| Time → pairing | Arrival coordinates are integer epoch nanoseconds represented as BigInt in memory. A gap greater than 10 s starts a new segment. Require reciprocal unique nearest neighbours with no reuse. Times and absolute pair deltas are decimal strings on the wire. |
| Pairing → report | Headings use the shortest circular difference in degrees. Positions are [latitude, longitude] in degrees with spherical distances in metres. Identical bodies refer to exact field text. |
| View → mapping | Exact original paths and arrivals determine coverage. The validity interval includes its start and excludes its end. Missing, partial or conflicting evidence cannot yield an unambiguous device. |
| Mapping → SI1 | Keep device, multiplexer and receiver declarations separate. Same or different declarations never establish physical independence. A null comparison suppresses SI1. A selected window with no pairs still yields a no-pairs assessment. |

The result contains view, paths, mapped, coverage, report, assessment, mc1, si1 and mapCoverage. The view contains BigInt and is not a JSON export. The base report stays unchanged. The mc1 artifact includes sourceMap only if a map was supplied. The si1 artifact adds reportSha256 to the assessment snapshot and includes the original map digest if available. Each artifact contains UTF-8 bytes of compact JSON with one trailing LF and a lowercase SHA-256 digest. The mapCoverage artifact is present whenever a map was supplied, with or without a selection. Use those bytes directly. Reformatting changes the digest.

## Changes in version 2

| Field | Meaning |
|---|---|
| si1 schema | `SECURITE-SI1/2`. All SI1/1 fields remain. |
| repeats | Constant-lag search over all eligible samples, independent of windowMs. Lags are signed milliseconds, arrival in B minus arrival in A. Without a lag, only the fields that could be determined are present. |
| assessment.repeats, repeatReading, contradictsMap | One of `sustained`, `partial`, `coincident`, `none`, `too-few-changes`, `not-assessed` or `different-formats`, its explanation, and whether a repeat contradicts two declared devices. |
| assessment.reasons | The former last reason on paired field strings is replaced by the repeat reading. |
| mapCoverage | `SECURITE-SM1-COVERAGE/1`. Every declared rule, including those that sourceMap omits. |

## Temporal API

`await analyzeTiming({name,bytes}, parameters)` accepts local ASCII inputs up to 2 MiB. Supply a short evidence basis and errorMs as null for unknown or an integer from 0 to 600000. Mode anchors requires CSV with header event_id,clock,ms,segment and explicitly matched A/B event IDs from a single ordered segment. Mode steering requires a single ordered UTC HTD/RSA log, inclusive first and last line numbers, a signed level in degrees, direction 1 or -1 and maxGapMs from 1 to 60000.

The result contains report and tu1, the latter in the same artifact format. Recorded intervals use milliseconds. Total uncertainty expands each endpoint once. An interval touching zero leaves order unresolved. The core does not infer physical delay, correct timestamps or use TU1 results to shift MC1 arrivals. No casebook is embedded.

The low-level `tuReport(book, bookHash, parameters, file, steeringReview, study)` delegates historical casebook analysis to a separately supplied trusted research function. Without it a known case cannot be evaluated. This repository ships neither that function nor the casebook. Local steering and anchor studies have no such dependency. The TU1 wire format and the two high-level entry points remain unchanged from version 1.
