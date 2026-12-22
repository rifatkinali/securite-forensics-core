# Preparing logger files

[Overview](../README.md) · [Limitations](LIMITATIONS.md) · [Field checks](FIELD_CHECKS.md)

A session comparison reads one text log with ISO times and a label for each source. Ship loggers write other formats, one file per device, and often more data than the core accepts at once. [import.mjs](../tools/import.mjs) prepares such files. It uses Node.js 22 or later and changes no original file.

~~~sh
node tools/import.mjs ../case-01 --types=GGA --zone=+00:00 GPS1=../logs/gps1 GPS2=../logs/gps2.raw
~~~

- The first argument is a new or empty folder outside the repository.
- Each source is a label and a file, or a label and a folder that holds only the files of one device. Files are ordered by their first recorded time.
- `--types` selects sentence types. Use three letters for any talker or five for one, such as `INGGA`. The default is GGA, RMC, HDT and THS, the types that the core compares.
- `--zone` states the offset of the logger clock from UTC. It is required when the lines do not state it. Take it from the logger setup or the ship's records. The tool cannot check it.

## Supported lines

| Format | Example prefix |
|---|---|
| ISO Z | `2024-02-11T00:00:00.010612Z $GPGGA,...` |
| MM/DD/YYYY | `07/17/2023,20:41:25.953,$GPGGA,...` |
| NAV | `NAV 2025/01/09 14:25:20.432 DPS112 $GPGGA,...` |

Dates with the day first are refused when a number above 12 reveals them. If no such number occurs, the report says that the order is assumed.

## What it writes

| File | Content |
|---|---|
| `2024-02-11T0000.log` | Merged lines of one time block, ready for `analyzeSession` |
| `2024-02-11T0000.index.tsv` | Source file, line number and byte offset for each line of that log |
| `set-aside.tsv` | Every line that was left out because of its time or prefix, with the reason |
| `import.json` | SHA-256 of each original file and log, counts, time range, longest gap and warnings |

Only the time prefix is rewritten. The sentence keeps its recorded text, damaged sentences included. Sentences of other types are counted by header and not copied. A line with second 60 stays in the log, where the core excludes and counts it.

A line whose time runs backwards is set aside, because the core refuses such a log. If a logger clock was corrected backwards, all lines up to the earlier time are set aside. Read the warnings and `set-aside.tsv` before you rely on the result. Overlapping files of two devices under one label look the same. The NAV format names the device in each line, so the tool warns when one label joins several names.

Each block is short enough for the core limits, with at most 99,000 sentences and 31 MB. A block border also divides the comparison, so record it with the result.

## Compare a prepared log

~~~js
import { readFileSync } from 'node:fs';
import { analyzeSession } from './core/src/index.mjs';

const name = '2024-02-11T0000.log', files = [{ name, bytes: readFileSync('../case-01/' + name) }];
const { view } = await analyzeSession({ files });
console.table(view.summary.series.map(({ id, kind, header }) => ({ id, kind, header })));
const { report } = await analyzeSession({ files, selection: { left: 1, right: 2, windowMs: 500 } });
console.log(report.comparison.matched, report.comparison.distance);
~~~

The report of the core refers to lines of the prepared log. Use the index file to reach the original bytes, and cite the original file with its SHA-256.

## How it was checked

The tool was run on the published recordings of all six cruises in the [field checks](FIELD_CHECKS.md), which use these three formats. For 15 of the 17 comparisons the result was compared with the logs that an earlier Python converter had made for those checks. All 380 logs were identical byte for byte. The index was followed back to the original file for all 28,958,897 lines, and every sentence was found at the stated place. The other two comparisons select a different sentence type for each source, which one import cannot do.

[A synthetic test](../tools/test.mjs) covers time zones, damaged lines, clock steps, division and refusals.

VDR exports, PCAPNG and other logger formats were not tested. An unknown format stops the import with a message.
