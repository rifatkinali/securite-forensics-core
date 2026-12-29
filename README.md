# SECURITE Forensics

**Cyber inspection of ship recordings after an incident**

An engine stops or the steering fails, and it looks like a fault. Was it one, or did a command come over the network? The answer is often lost, because parts are replaced and computers restarted before anyone looks at the recordings.

SECURITE Forensics reads these recordings after the event: captures of the ship network, logs of the bridge and exports of some voyage data recorders. It shows the traces that fit an intrusion and those that fit a fault or work on board, each with its line or packet. **It does not detect attacks and gives no verdict.** It shows an owner, a surveyor or an investigator what the recordings hold and where a specialist should look.

![A report on a synthetic capture. A computer that is not on the list of the ship stops the propulsion.](docs/figures/network.png)

*A synthetic case. A computer that is not on the list of the ship sets the propulsion from 1 to 0, and the shaft slows down at about the same time. Run `node examples/network.mjs --stranger` to print this page.*

**Version 0.10.1 · core 0.9.23-lab · API contract 2.0.0 · [Apache License 2.0](LICENSE)**

[Examples](examples/README.md) · [Methods](docs/METHODS.md) · [Glossary](docs/GLOSSARY.md) · [Limitations](docs/LIMITATIONS.md) · [API contract](core/contracts/README.md) · [Reproduction](docs/REPRODUCTION.md)

## What it can show

| Question | What it needs |
|---|---|
| Did a command come over the network before the event, and [from which computer](docs/NETWORK.md)? | A capture of the control network with Modbus TCP or Siemens S7 |
| Was this computer [allowed to give commands](docs/NETWORK.md#the-list-of-the-ship), and was service work noted? | The capture and a list that the ship fills in |
| Did the engine or the rudder change [after a command, after an order or without either](docs/NETWORK.md#one-time-line)? | The capture and a log of the bridge |
| Did several devices fall silent at once, as in a loss of power? | A capture or a log |
| What did the rudder, the engine, the alarms, the heading and the speed do in the [minutes around the event](docs/REPORT.md#what-changed)? | A log of the bridge or a capture of its network |
| How wrong was the [clock of the recorder](docs/REPORT.md#the-clock)? | The same |
| Do two devices agree because one [only repeats the other](docs/RELAY.md)? | The same |

**The first three need a capture that was running before the event.** Most ships may not have one, and a voyage data recorder does not hold this traffic. An intruder who sends a usual command from the usual computer looks like the crew. A command from a local panel or a program inside the device does not pass the network and is not seen. [What it cannot tell](docs/NETWORK.md#what-it-cannot-tell) lists the rest.

## Look at a recording

No installation is needed. Open [docs/index.html](docs/index.html) on GitHub, choose *Download raw file* and open the saved file in a browser. Drop the recordings on it and enter the time of the event. The recordings stay on your computer. The page reads network captures, text logs, [exports of FURUNO voyage data recorders](docs/IMPORT.md#voyage-data-recorders) and [one text layout](docs/IMPORT.md#supported-lines) of another recorder. It also has two synthetic recordings to try.

Work on a copy. Keep the original recording, the control device and the computers as they are until a specialist has copied them.

If you use an AI assistant that can run commands, let it read [AGENTS.md](AGENTS.md) first. It explains which command fits which recording and what the results do not show.

## What was tested

| Part | Tested with | Not tested |
|---|---|---|
| Reading of Modbus TCP commands | 551,790 commands in 100 published laboratory captures, all counts equal to Wireshark | A capture from a ship |
| Reading of [Siemens S7](docs/NETWORK.md#siemens-s7) commands | 6,096 commands in a synthetic capture and the 12 stops in a published exercise, all equal to Wireshark | A real capture with written values, and a capture from a ship |
| Marks for unusual commands | [Three laboratory recordings](docs/ATTACK_CHECK.md) in which an attacker writes to a controller, with a plan written before the run: the attacker was named at all six moments within 5 minutes of the first command. **After 14.5 minutes one of the three recordings was called usual.** The usual computer was marked wrongly once. In normal recordings nothing was marked at 24 moments in each of two, but [8 of 36 other files](docs/NETWORK.md#how-it-was-checked) had false marks | A ship, and an intruder on the usual computer |
| List of the ship and common time line | Synthetic recordings | Recordings of a real event |
| Navigation messages | [Published recordings](docs/FIELD_CHECKS.md) of five research vessels and a short log of a merchant ship. 12.5 million pairs equal to a separate program. [One recording of a collision](docs/FIELD_CHECKS.md#a-voyage-data-recorder-and-a-collision) | A recording of an accident with rudder and engine |
| Logger times with a space or `T` before the hour and a comma after the time | [117 private logs from one ship](docs/IMPORT.md#one-ship-with-two-timestamp-formats). All 2,307 blocks were read by the core. Only totals are public. | The clock offset, sensor identities and the order of physical events |
| Text of a voyage data recorder with a channel in each line | 12 hours of a real recorder, equal to a separate program | Other makers |
| Exports of voyage data recorders: two FURUNO layouts and [five of JRC and Danelec](docs/IMPORT.md#jrc-and-danelec) | Synthetic files | A real export |

The totals and the errors that were found are in [the network report](docs/NETWORK.md#how-it-was-checked), [the field checks](docs/FIELD_CHECKS.md) and [the search for repeats](docs/RELAY.md#how-it-was-checked). This is research software. These checks do not measure how well it tells an intrusion from a fault.

## Agreement is not confirmation

Several devices on the bridge show the heading and the position. When two of them agree, it looks like a confirmation. It may not be one, because a device can simply pass on what it received from the other. This matters when a wrong value is suspected, and the tool searches for such repeats.

![Two charts of synthetic headings. Every INS value lies on the line of gyro 1. The values of gyro 2 scatter around it.](docs/figures/relay.svg)

*To the eye both devices follow gyro 1. Only gyro 2 is a second measurement. Run `node examples/relay.mjs` to repeat this with synthetic records. On short records with coarse values, separate instruments can also look like copies. The [error rates](docs/RELAY.md#how-it-was-checked) are measured on ship recordings.*

## Try it on the command line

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
| Did a command come over the network before a stop? | `node examples/network.mjs` | An unknown computer, the usual computer and a loss of power, shown by commands, the list of the ship and silent devices |
| What does a recording hold? | `node examples/report.mjs` | An interruption, two diverging GPS receivers and a repeated heading |
| Which arrivals can be paired? | `node examples/compare.mjs` | Counts at two windows and the device declaration |
| Does one feed repeat the other with a delay? | `node examples/repeats.mjs` | Lag, matching value changes and the paired count that misses them |
| Does an INS only repeat the gyro in another sentence type? | `node examples/relay.mjs` | Matching value changes of a copy and of a separate gyro |
| Where do recorded positions diverge? | `node examples/packets.mjs` | Packet references and distances before and after a synthetic offset |
| Can a single offset explain two clocks? | `node examples/anchors.mjs` | Compatibility under three uncertainty assumptions |
| Can we order two threshold crossings? | `node examples/timing.mjs` | The boundary where order becomes unresolved |

## Repository layout

| Path | Purpose |
|---|---|
| [examples/](examples/README.md) | Executable walkthroughs with assertions and expected results |
| [docs/](docs/METHODS.md) | Scientific methods, interpretation limits and reproducibility |
| [tools/](docs/IMPORT.md) | The report on [control commands](docs/NETWORK.md) with the list of the ship and the common time line, the [one-page report](docs/REPORT.md) of the bridge and the [search for repeated headings](docs/RELAY.md). Import of five ship logger formats, of network captures and of two layouts of FURUNO voyage data recorders, with an index back to the original bytes |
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

Open a [GitHub issue](https://github.com/rifatkinali/securite-forensics-core/issues) for a question or a problem report. Issues are public. Never attach real recordings, ship names or wiring plans, and show the problem with synthetic data. For a weakness in the software see [SECURITY.md](SECURITY.md). [What a review found](docs/REVIEW.md) lists corrected and open points. To cite the software, use [CITATION.cff](CITATION.cff) or the "Cite this repository" button on GitHub.

## Licence

Copyright 2026 Rıfat Kınalı. The code, documentation and synthetic examples in this repository are available under the [Apache License 2.0](LICENSE). Keep the [NOTICE](NOTICE) file when you redistribute them.
