# SECURITE Forensics

**Offline analysis of recorded marine navigation data**

Several devices on a ship's bridge show the heading and the position. When two of them agree, it looks like a confirmation. It may not be one, because a device can simply pass on what it received from the other.

SECURITE Forensics reads the recordings of such devices after the event. It helps an investigator to find values that one device only repeats from another, and leads every result back to the recorded line or packet. It is meant for research, teaching and technical investigation. It supports an expert and gives no verdict by itself.

![Two charts of synthetic headings. Every INS value lies on the line of gyro 1. The values of gyro 2 scatter around it.](docs/figures/relay.svg)

*To the eye both devices follow gyro 1. Only gyro 2 is a second measurement. Run `node examples/relay.mjs` to repeat this with synthetic records. On short records with coarse values, separate instruments can also look like copies. The [error rates](docs/RELAY.md#how-it-was-checked) are measured on ship recordings.*

**Version 0.9.23-lab · API contract 2.0.0 · [Apache License 2.0](LICENSE)**  
This is research software. This version has been checked with synthetic records and with [published recordings](docs/FIELD_CHECKS.md) from five research vessels and with a short log of a merchant ship. Its calculations matched a separate program on 12.5 million pairs. That is not a measure of how well it finds faults or attacks.

[Examples](examples/README.md) · [Methods](docs/METHODS.md) · [Glossary](docs/GLOSSARY.md) · [Limitations](docs/LIMITATIONS.md) · [API contract](core/contracts/README.md) · [Reproduction](docs/REPRODUCTION.md)

## See what a recording holds

No installation is needed. Open [docs/index.html](docs/index.html) on GitHub, choose *Download raw file* and open the saved file in a browser. Drop the recording on it. A [one-page report](docs/REPORT.md) lists the devices, the interruptions, the largest differences, the repeats and the error of the recorder clock. Give the time of an event, and it shows what the rudder, the engine, the alarms, the heading and the speed did in the [minutes around it](docs/REPORT.md#what-changed). The recording stays on your computer. From a capture of the control network it lists the [commands given before the event](docs/NETWORK.md) and the computers that sent them. With the log of the bridge it puts the commands and the changes of the engine and the rudder on [one time line](docs/NETWORK.md#one-time-line), and with a [list of the ship](docs/NETWORK.md#the-list-of-the-ship) it tells which computers may give commands. This helps when a stop looks like a fault and an intrusion cannot be excluded. The page reads network captures, text logs and one [export of voyage data recorders](docs/IMPORT.md#voyage-data-recorders).

If you use an AI assistant that can run commands, let it read [AGENTS.md](AGENTS.md) first. It explains which command fits which recording and what the results do not show.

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
| What does a recording hold? | `node examples/report.mjs` | An interruption, two diverging GPS receivers and a repeated heading |
| Did a command come over the network before a stop? | `node examples/network.mjs` | An unknown computer, the usual computer and a loss of power, told apart by commands and silent devices |
| Does an INS only repeat the gyro in another sentence type? | `node examples/relay.mjs` | Matching value changes of a copy and of a separate gyro |
| Where do recorded positions diverge? | `node examples/packets.mjs` | Packet references and distances before and after a synthetic offset |
| Can a single offset explain two clocks? | `node examples/anchors.mjs` | Compatibility under three uncertainty assumptions |
| Can we order two threshold crossings? | `node examples/timing.mjs` | The boundary where order becomes unresolved |

## Repository layout

| Path | Purpose |
|---|---|
| [examples/](examples/README.md) | Executable walkthroughs with assertions and expected results |
| [docs/](docs/METHODS.md) | Scientific methods, interpretation limits and reproducibility |
| [tools/](docs/IMPORT.md) | Import of three ship logger formats, of network captures and of one voyage data recorder export, with an index back to the original bytes. A [search for repeated headings](docs/RELAY.md) across HDT and THS, a [one-page report](docs/REPORT.md) and a report on [control commands](docs/NETWORK.md) in a network capture |
| [web/](docs/REPORT.md#in-the-browser) | Source of the page in `docs/index.html`, which runs the core and the tools in a browser |
| [validation/](docs/FIELD_CHECKS.md) | Scripts and results for the checks on published ship recordings |
| [core/src/](core/src/index.mjs) | ES module entry point for `analyzeSession` and `analyzeTiming` |
| [core/contracts/](core/contracts/v2.json) | Machine-readable keys, units and wire formats |
| [core/tests/](core/tests/README.md) | Contract tests, synthetic inputs and frozen browser expectations |
| [core/tools/](core/tools/integrity.mjs) | Byte verification and [fixture generation](core/tools/generate.py) |

The [core snapshot](core/README.md) has its own manifest. Run commands in its README from inside `core/`. The root documentation, examples, tools and validation scripts are maintained separately. The [reproduction guide](docs/REPRODUCTION.md) lists the checks and the version labels in exports.

## Scope and responsible use

This is a research library for existing recordings. It provides no live navigation service or automatic incident verdict. Use synthetic data for shared examples. Keep all recordings, wiring plans, reports and identifying details outside this tree. The [field checks](docs/FIELD_CHECKS.md) cite published recordings and store totals only. Read the [interpretation limits](docs/LIMITATIONS.md) before drawing conclusions and the [review guide](CONTRIBUTING.md) before preparing changes.

## Questions and citation

Open a [GitHub issue](https://github.com/rifatkinali/securite-forensics-core/issues) for a question or a problem report. Issues are public. Never attach real recordings, ship names or wiring plans, and show the problem with synthetic data. To cite the software, use [CITATION.cff](CITATION.cff) or the "Cite this repository" button on GitHub.

## Licence

Copyright 2026 Rıfat Kınalı. The code, documentation and synthetic examples in this repository are available under the [Apache License 2.0](LICENSE). Keep the [NOTICE](NOTICE) file when you redistribute them.
