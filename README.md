# SECURITE Forensics

**Offline analysis of recorded marine navigation data**

SECURITE Forensics traces navigation measurements back to the recorded lines or packets that carried them. Use the JavaScript scientific core to compare two series, inspect declared signal paths and test how timing assumptions change an interpretation.

**Version 0.9.23-lab · API contract 2.0.0 · [Apache License 2.0](LICENSE)**  
This is research software. This version has been checked with synthetic records and with [published recordings](docs/FIELD_CHECKS.md) from five research vessels and with a short log of a merchant ship. Its calculations matched a separate program on 12.5 million pairs. That is not a measure of how well it finds faults or attacks.

[Examples](examples/README.md) · [Methods](docs/METHODS.md) · [Glossary](docs/GLOSSARY.md) · [Limitations](docs/LIMITATIONS.md) · [API contract](core/contracts/README.md) · [Reproduction](docs/REPRODUCTION.md)

## Try a comparison

The package requires Node.js 22 or later. This version was tested with Node.js 22.24.0 and 24.16.0. Run these commands from the repository root. The examples use bundled synthetic records and require no package installation, network connection or vessel data.

~~~sh
node core/tests/contracts.mjs
node examples/compare.mjs
~~~

After listing four series, the example prints the following two lines.

~~~text
100 ms | 0 pairs | declared device same | independence unverified
500 ms | 6 pairs | declared device same | independence unverified
~~~

Why does the result change? The six eligible pairs of position messages have recorded arrival differences of 112 ms. A 100 ms window excludes all six candidate pairs. A 500 ms window admits them. The plan declares one source device (GNSS-1) and two downstream receivers (ECDIS-1 and VDR-1). The output field “declared device” refers to the source. Neither the wider window nor the map establishes physical independence.

To use your own logger files or network captures, [prepare them](docs/IMPORT.md) first.

## Choose a question

| Question | Run from the repository root | What to inspect |
|---|---|---|
| Which arrivals can be paired? | `node examples/compare.mjs` | Counts at two windows and the device declaration |
| Does one feed repeat the other with a delay? | `node examples/repeats.mjs` | Lag, matching value changes and the paired count that misses them |
| Where do recorded positions diverge? | `node examples/packets.mjs` | Packet references and distances before and after a synthetic offset |
| Can a single offset explain two clocks? | `node examples/anchors.mjs` | Compatibility under three uncertainty assumptions |
| Can we order two threshold crossings? | `node examples/timing.mjs` | The boundary where order becomes unresolved |

## Repository layout

| Path | Purpose |
|---|---|
| [examples/](examples/README.md) | Executable walkthroughs with assertions and expected results |
| [docs/](docs/METHODS.md) | Scientific methods, interpretation limits and reproducibility |
| [tools/](docs/IMPORT.md) | Import of three ship logger formats and of network captures, with an index back to the original bytes. A [search for repeated headings](docs/RELAY.md) across HDT and THS |
| [validation/](docs/FIELD_CHECKS.md) | Scripts and results for the checks on published ship recordings |
| [core/src/](core/src/index.mjs) | ES module entry point for `analyzeSession` and `analyzeTiming` |
| [core/contracts/](core/contracts/v2.json) | Machine-readable keys, units and wire formats |
| [core/tests/](core/tests/README.md) | Contract tests, synthetic inputs and frozen browser expectations |
| [core/tools/](core/tools/integrity.mjs) | Byte verification and [fixture generation](core/tools/generate.py) |

The [core snapshot](core/README.md) has its own manifest. Run commands in its README from inside `core/`. The root documentation, examples, tools and validation scripts are maintained separately. The [reproduction guide](docs/REPRODUCTION.md) lists the checks and the version labels in exports.

## Scope and responsible use

This is a research library for existing recordings. It provides no live navigation service or automatic incident verdict. Use synthetic data for shared examples. Keep all recordings, wiring plans, reports and identifying details outside this tree. The [field checks](docs/FIELD_CHECKS.md) cite published recordings and store totals only. Read the [interpretation limits](docs/LIMITATIONS.md) before drawing conclusions and the [review guide](CONTRIBUTING.md) before preparing changes.

## Licence

Copyright 2026 Rıfat Kınalı. The code, documentation and synthetic examples in this repository are available under the [Apache License 2.0](LICENSE). Keep the [NOTICE](NOTICE) file when you redistribute them.
