# Preparing recordings

[Overview](../README.md) · [Limitations](LIMITATIONS.md) · [Field checks](FIELD_CHECKS.md)

Three tools prepare recordings that the core does not read directly. They use Node.js 22 or later, write to a new folder and change no original file. Use the first for text files of a logger, the [second](#network-captures) for network captures and the [third](#voyage-data-recorders) for the export of a voyage data recorder.

## Logger files

A session comparison reads one text log with ISO times and a label for each source. Ship loggers write other formats, one file per device, and often more data than the core accepts at once. [import.mjs](../tools/import.mjs) prepares such files.

~~~sh
node tools/import.mjs ../case-01 --types=GGA --zone=+00:00 GPS1=../logs/gps1 GPS2=../logs/gps2.raw
~~~

- The first argument is a new or empty folder outside the repository.
- Each source is a label and a file, or a label and a folder that holds only the files of one device. Files are ordered by their first recorded time.
- `--types` selects sentence types. Use three letters for any talker or five for one, such as `INGGA`. The default is GGA, RMC, HDT and THS, the types that the core compares, and RSA, ROR, HTD, ETL, RPM, PRC, TRC, TRD, ALR and ALF for the [list of changes](REPORT.md#what-changed).
- `--zone` states the offset of the logger clock from UTC. It is required when the lines do not state it. Take it from the logger setup or the ship's records. The tool cannot check it.

### Supported lines

| Format | Example prefix |
|---|---|
| ISO Z | `2024-02-11T00:00:00.010612Z $GPGGA,...` |
| MM/DD/YYYY or DD/MM/YYYY | `07/17/2023,20:41:25.953,$GPGGA,...` |
| NAV | `NAV 2025/01/09 14:25:20.432 DPS112 $GPGGA,...` |
| YYYY-MM-DD | `2026-01-01 00:00:00.000, $GPGGA,...` or `2026-01-01T00:00:00, $GPGGA,...` |
| YYYY/MM/DD with a channel | `2026/01/01 00:00:00.100,33,$HEHDT,...` |

In the `YYYY-MM-DD` format with a comma after the time, a space or `T` can separate the date from the time. Both forms accept whole seconds or up to nine digits after the decimal point. The `T` alone gives no time zone. Supply the logger offset with `--zone` or enter it on the page. An ISO Z line keeps its UTC time even in a file that also holds local times.

In the last format, the number after the time is the channel of a voyage data recorder, so one file holds several devices. Each channel gets a label of its own, such as `VDR_33` when the source is called `VDR`. Give all files of the recording as one folder.

**A date such as 02/11/2024 can be read in two ways.** A number above 12 in any file of the device shows the order. Without one the import stops and asks for `--dates=day` or `--dates=month`, and the page asks in its form. The report repeats what was entered.

### What it writes

| File | Content |
|---|---|
| `2024-02-11T0000.log` | Merged lines of one time block, ready for `analyzeSession` |
| `2024-02-11T0000.index.tsv` | Source file, line number and byte offset for each line of that log |
| `set-aside.tsv` | Lines set aside because of the time, prefix or a NUL byte, with the reason |
| `import.json` | SHA-256 of each original file and log, counts, time range, longest gap and warnings |

Only the time prefix and the line end are rewritten. The sentence keeps its recorded text, including a damaged checksum. If a sentence contains a NUL byte, the importer sets the whole line aside because the core would reject the entire block. The review table shows the byte as `\x00` and gives the original line number and byte offset. Keep this table private. Sentences of other types are counted by header and not copied. A line with second 60 stays in the log, where the core excludes and counts it.

A line ends at a line feed, and at a carriage return that is followed by more text, because the core ends a line there too. This happens when a logger loses a line feed. The text after the return is then read as a line of its own. Without a time it is set aside. The tool warns and gives the number, as `cuts` in `import.json`. The line numbers in the index count these lines, so a program that counts only line feeds gives lower numbers after them. The byte offset is exact in both cases. Several carriage returns directly before a line feed belong to one line end.

A single line with a time more than a minute ahead of the lines before and after it is set aside too. If a logger file holds several channels, each has its own order, and lines of different channels may be up to 10 s apart.

A line whose time runs backwards is set aside, because the core refuses such a log. If a logger clock was corrected backwards, all lines up to the earlier time are set aside. Read the warnings and `set-aside.tsv` before you rely on the result. Overlapping files of two devices under one label look the same. The NAV format names the device in each line, so the tool warns when one label joins several names.

Each block is short enough for the core limits, with at most 99,000 sentences and 31 MB. A block border also divides the comparison, so record it with the result.

### Compare a prepared log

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

### How it was checked

The tool was run on the published recordings of all six cruises in the [field checks](FIELD_CHECKS.md), which use the first three formats. For 15 of the 17 comparisons the result was compared with the logs that an earlier Python converter had made for those checks. All 380 logs were identical byte for byte. The index was followed back to the original file for all 28,958,897 lines, and every sentence was found at the stated place. The other two comparisons select a different sentence type for each source, which one import cannot do.

The format with a channel was checked on [12 hours of a real recorder](FIELD_CHECKS.md#a-voyage-data-recorder-and-a-collision). A separate Python program read all 962,525 lines and gave the same logs byte for byte and the same places.

The run on the cruises was made before carriage returns inside a line were handled. [A synthetic test](../tools/test.mjs) covers time zones, damaged lines, carriage returns, clock steps, division and refusals.

### One ship with two timestamp formats

Version 0.10.1 read all 117 daily files from one ship. In 114 files a space separated the date and time and the logger wrote milliseconds. In three files it used `T` and whole seconds. Neither form stated a time zone. The files are private. Only combined counts are available, so the check cannot be repeated from this repository alone.

Each file was checked against its earlier digest and passed separately to `importLogs` with the default message types. The single label `LOG` stood for the file. The offset `+00:00` preserved the clock readings for this check. It does not establish that the clock used UTC.

| Where the input lines went | Lines |
|---|---:|
| Outside the selected message types | 776,427,169 |
| Set aside because the sentence contained a NUL byte | 23 |
| Set aside because the time went backwards among selected messages | 13 |
| Written to the prepared logs | 129,888,167 |
| **Total read** | **906,315,372** |

The core ran `analyzeSession` separately on each of the 2,307 prepared blocks. Of the lines in those blocks, **128,014,311** passed the position or heading checks, 53 failed them and 1,873,803 carried other message types. No series were paired. These counts measure what the software could read. They give no independent check of sensor identity, clock accuracy or event order.

The [command-line tests](../tools/test.mjs) and [page tests](../web/test.mjs) use made-up lines to check both timestamp forms and the handling of an embedded NUL byte.

## Network captures

The core reads classic PCAP files up to 32 MiB. Wireshark and similar programs save PCAPNG by default, and radar traffic soon exceeds the core limits. [capture.mjs](../tools/capture.mjs) reads both formats and writes only the packets that carry the requested sentences.

~~~sh
node tools/capture.mjs ../case-02 --types=GGA,HDT ../captures/bridge_00001.pcapng ../captures/bridge_00002.pcapng
~~~

- Files are ordered by their first packet. Packets keep their recorded bytes. Times keep every digit down to one nanosecond.
- A packet is kept if a requested sentence starts anywhere in its data. Other packets are counted and not copied. The core then decides which of the kept packets it can use. It reads Ethernet, IPv4 and UDP without fragments.
- Each capture interface is written to its own files, such as `if1-2024-02-11T0200.pcap`. Use `--join` to compare two interfaces in one session. A packet recorded on both would then count twice. Classic PCAP does not name its interface, so give files from one capture point only.
- `import.json`, the index files and `set-aside.tsv` work as above. The index names the source file, the packet number, the byte offset and the interface. Packets without a time, or with a time that runs backwards on their interface, are set aside.
- A capture that ends inside a block or packet is read up to that point, and the number of unread bytes is reported. A damaged block elsewhere stops the import.

The packet number counts packets only. Wireshark may also number custom blocks, so its frame numbers can be higher. The byte offset is exact in both cases.

### Sentences behind a device header

Some devices send bytes of their own before a sentence. Furuno radar networks do this with 8 or 20 bytes. The core does not read these sentences from a capture, and the tool warns when it finds them. Add `--text` to write a text log instead:

~~~text
2023-11-14T22:13:20.000000000Z udp_10.0.0.1_5000_10.0.0.255_10036: $IIHDT,310.4,T*24
~~~

The label holds the sender and receiver with their ports, so each network path stays a series of its own. Only lines with a requested sentence are written, with their recorded text. The device header is left out and not interpreted. The index gives the byte of the sentence in the original file. Packets that the core could not use, and sentences with binary bytes, are listed in `set-aside.tsv`.

### How the capture import was checked

- **Public test set.** On the 48 files of a [PCAPNG test set](https://github.com/hadrielk/pcapng-test-generator), number, time, length and bytes were equal to Wireshark 4.2.2 for all 140 packets. Wireshark also listed 28 custom blocks, which hold no packet.
- **Ship sentences.** Two hours of heading sentences from RR2401 were put into UDP packets by a script, and Wireshark wrote them as PCAPNG. After the import the core gave the same 35,905 pairs, differences and times as for the text log.
- **Boat networks.** Six recordings from the networks of small craft, in the public [radar-recordings](https://github.com/keesverruijt/radar-recordings/tree/caa80bb4154d18163e2bd98b077ea92b7feaa67f) collection, hold 27,029 GGA and HDT sentences. The text form gave the same sentences, times and network paths as Wireshark, with none missing and none added, and the core accepted all of them. In the five Furuno recordings, 25,955 of 25,957 sentences lie behind a device header. Without the tool the core refused four of the recordings, for their format, size, number of records or time order, and accepted one sentence in the other two. The collection has no license file, so the recordings are cited and not included.
- **Synthetic test.** [test-capture.mjs](../tools/test-capture.mjs) covers both formats, byte orders, clock units, sections, interfaces, device headers and damaged files.

The boats are yachts and small craft. No capture from the bridge network of a merchant ship was available. Such a capture can contain traffic that these checks do not cover.

## Voyage data recorders

Every manufacturer exports its recorder (VDR) in its own layout, and most layouts are not published. [vdr.mjs](../tools/vdr.mjs) reads two layouts of FURUNO exports and [some files of JRC and Danelec](#jrc-and-danelec). A FURUNO export has a folder with the file `Track.txt`.

| Files beside `Track.txt` | Layout |
|---|---|
| `serial.1.000000001` | One file per stream, from older models |
| `block.1.5000` or `block.1.5000.gz` | Packed blocks, from the VR-7000 series |

Other exports are refused. See [what to ask for](#other-recorders).

~~~sh
node tools/vdr.mjs ../case-03 ../vdr-export
~~~

It writes the same files as the other tools: logs within the core limits, an index back to file, line and byte, the lines set aside and a report.

- **Only messages are read.** Files with sound and pictures stay closed. In a packed block they are in the same file, so it is unpacked and they are passed over. The alarms of the recorder itself and the values of its contacts and analog inputs, which may include the rudder, are not read either. From the settings only the names of the inputs are used, not the name of the ship.
- **Packed blocks.** A line number counts inside the file with the messages, such as `serial.5000` in `block.1.5000`. `import.json` gives its name as `member`. A block that is damaged or holds no messages is listed under `closed` with the time of its start, and the others are still read.
- **Each input keeps its own label**, for example `Gyro_1.c9-42`. The end is the number of the input in the recording. For single files it is hexadecimal as in the lines, for packed blocks decimal as in the settings. An input without a certain name is called `Port`.
- **The clock is that of the recorder.** `Track.txt` gives the start of every block of 15 s. It decides whether the day or the month comes first in a date. If most times do not fit their block, the import stops. A single line more than 30 s before or 75 s after the start of its block is set aside.
- **Carriage returns.** One inside a line ends it, as for logger files. The tool gives their number.
- **Changes after the export.** The export has a list of MD5 digests, and a check file over this list. The tool compares every file it reads and names those that differ. For single files the recorder software reads them as Windows text, so the bytes after the first `1A` are not covered. The digest of a packed block covers all its bytes. MD5 shows accidental changes. Someone who changes a file on purpose can also write a new list.

### JRC and Danelec

Give the folder, or a folder above it. A `.vee` file can also be named itself. The result has the same files as above.

| Files | Recorder | Where the time comes from |
|---|---|---|
| `202601010200/L0190000.log` | JRC JCY-1800 and JCY-1850 | The folder gives the date and the hour, the name of the file the minute (here 02:19), and each record the second and steps of 5 ms |
| `202601010200/L_190000.log` | JRC JCY-1900 | Every record has its full time, to 0.01 s |
| `260101,020000,DD,1.dat` | Danelec DM100 and others with these names | A line `Time : 2026-01-01 02:00:00.100` or `TIME:2026-01-01 02:00:00 UTC` before the messages. The second one gives whole seconds only |
| `NAME.vee` | Danelec download, also from the Sperry Marine VoyageMaster IV | Each period of 15 s has a time, and each record in it tenths of a second |

- **Only messages are read.** Sound, pictures, settings, the alarms of the recorder and the names of the inputs are not. An input is called `Port` with the number in the recording, such as `Port.4`. On a JCY-1800 or JCY-1850 the channel on the recorder is one higher, here CH 5. `Port.net-200` is an input from the network in a `.vee` file.
- **Messages of the maker.** Some recorders store rudder, engine and contacts in messages of their own, such as `$LDXA`, `$PDANA` or `$PRMS`. The report does not know them. `otherSentences` in `import.json` counts them.
- **Places in the files.** Most of these files are not text. A line number counts the messages and damaged places from the start of the file, and the byte leads to the first letter of the message. In a `.vee` file a message can go on in a later record. It is counted where it ends and gets the time of its last part.
- **Damage.** A damaged record and a message without an end or without a time are set aside, and the records after them are still read. Files and periods that cannot be read are listed under `closed`, as are messages in a `.vee` file that have lost the start of their period. A file name that leaves the minute open is not guessed. Folders that cannot be opened and links to folders are named and not read.
- **Wrong times.** A time that jumps ahead and comes back within a minute is set aside, and in a `.vee` file the whole period. A step ahead that lasts longer is kept, because a pause or a clock that was set looks the same. The report names it if it is more than one hour. After a step back, messages are set aside until their time passes the last one before the step. The report counts them and gives the first place and the largest step. It also says if the times differ by more than one hour from the names of the files.
- **A time that falls back in a `.vee` file.** Such a file can be written in a circle, or the clock was set back. If the file ends with an earlier time than it begins, the tool puts the parts in the order of their time, says so and gives the place. The line numbers then follow this order, so use the byte. Without a directory the messages of the last period before the step are not used, because older ones can stand there. For the same reason a period before a damaged stretch can lose its messages. It is then listed under `closed`.
- **Checksums.** Newer `.vee` files have checksums, and the tool compares those of the messages. They show accidental damage only. The other layouts have none that the tool knows.
- **One recording at a time.** Two recordings below one folder, or two `.vee` files, are refused.

### How the recorder import was checked

**No export of a real FURUNO recorder was available.** The layout was worked out from the synthetic sample of [vdr-review](https://github.com/newqqo/vdr-review) (MIT License) and from its published format notes. Those notes come from real exports. No code was copied and the sample is not included here.

All 990 lines of the sample were read. A separate Python reading gave the same counts and times, and all 56 digests in its list agreed. [A synthetic test](../tools/test-vdr.mjs) writes the event of `examples/event.mjs` in this layout and gets the same log back. It also covers date order, changed files, missing blocks, damaged lines and refusals. A made-up recording of 12 hours was read in a few seconds.

**No sample of the packed blocks was available either.** This layout rests on the format notes and the open program of vdr-review alone. That project says that it compared two such exports with the player of the manufacturer. The synthetic test packs the same event into blocks and gets the same log back. It also covers damaged, empty, foreign and missing blocks. The page has its own program to unpack them, because browsers offer none that fits. In a separate run it gave the same bytes as Node.js on 2,008 random files. Of 2,008 damaged, cut or extended files it refused the same ones.

**No real file of JRC or Danelec was available.** These layouts come from the format notes and the open program of vdr-review, as of 28 December 2026. No code was copied. That project says that it compared parts of recordings with the players of the makers: three of the JCY-1800 and JCY-1850, one of the JCY-1900 and three `.vee` files. It compared none of the files with the time before the messages. [A synthetic test](../tools/test-vdr-raw.mjs) writes the same event in all layouts and gets the same log back. It also covers damaged and cut files, wrong times and refusals. The test files were written from the same notes, so they cannot show an error in the notes.

Before relying on a result, compare a few values with the software of the manufacturer. In packed blocks an input carries the number that it has in the settings. If a model numbers its inputs differently, the names could be wrong or missing, while the numbers stay those of the recording.

### Other recorders

Many recorders come with a program that converts a recording to open formats. The IMO asks that such a program be [on the storage device or in the recorder](https://wwwcdn.imo.org/localresources/en/KnowledgeCentre/IndexofIMOResolutions/MSCResolutions/MSC.333(90).pdf) (MSC.333(90), section 9.2.5). The imports for logger files and recorders and the page recognise the recorders below by the names of their files and say what to ask for. A name shows a layout. It does not prove the maker.

| Recorder | Recognised by | What to ask for |
|---|---|---|
| Danelec DM100 to DM500 | `.vee` | [Can be read](#jrc-and-danelec). If it is refused: in VDR Explorer, *Tools* and *Export Data*, with the serial data as text. **Not *Export raw data*. It leaves out the times** |
| JRC JCY-1900 | `202601010000/L_000012.log` | [Can be read](#jrc-and-danelec). If it is refused: the conversion with the JRC software. The file with `DD` in its name holds the messages |
| JRC JCY-1800 and JCY-1850 | `202601010000/L0010000.log` | [Can be read](#jrc-and-danelec). If it is refused: the conversion with the JRC software |
| Several makers | `260101,000000,DD,1234567.txt` | Files with `DD` hold the messages, but every maker writes the lines differently. One layout [can be read](#supported-lines) as logger files, with the channel after the time, and one with the ending `.dat` [as recorder files](#jrc-and-danelec) |
| Consilium F2 | `260101,000000,1234567.zip` | The file with `DD` in each ZIP |
| AMI X-VDR | `X-VDR.xml`, `Archive/20260101/0000` | The text file in each ZIP below `Archive` |
| Netwave NW6000 | Not recognised | In the player, the page *options* and *Export Converted Dataset* |
| Rutter 100G2 | `NMEADir.vdr`, `MainNMEA` | No text export is known. Ask the maker |
| Highlander HLD-B | `2026010100/20260101000000.dat` | Ask the maker for a text with the full time in every line |

**One real sample of these texts was available**, from the row *Several makers*, and its maker is not named in it. The others may be refused. Keep the original recording in any case. The number at the end of some file names can be the IMO number of the ship. Do not publish it.

The names come from manuals of [Danelec](https://cdn.prod.website-files.com/660d3cdafac9c4d8c27957a8/68f9f79035bee44de8b4d3c2_User%20Manual%20-%20VDR%20Explorer.pdf), [JRC](https://www.manualslib.com/manual/3515132/Jrc-Jcy-1900.html?page=101), [Consilium](https://www.manualslib.com/manual/2953894/Consilium-Vdr-F2.html?page=44), [AMI](https://www.amimarine.com/wp-content/uploads/2020/12/08012-VDR-Replay-User-Manual-Iss01-Rev06.pdf), [Netwave](https://www.marinsat.com/marinsat/dosyalar/dosya/nw6000.pdf) and Rutter, and from the notes of vdr-review for the raw JRC files and Highlander.
