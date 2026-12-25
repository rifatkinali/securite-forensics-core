# Checks on ship recordings

The unmodified core was run on published recordings from five research vessels on six cruises and on AIS traffic received at a river station. A separate Python program repeated each calculation from the original files. The two agreed on every pair and every AIS position report. Of five later checks, two cover receivers during real jamming and spoofing tests on land and the clock offsets on the ships. A third adds known errors to the ship recordings and counts which ones the exported figures show. A fourth traces the headings and positions in a short log of a merchant ship. A fifth reads a voyage data recorder and the recording of a collision.

This shows that the core reads these recordings and computes what the [methods](METHODS.md) describe. It does not show which sensor was right. The ship recordings contain no known attack or fault label, so detection rates cannot be derived from them as they are.

## Recordings

The ship recordings come from the [Rolling Deck to Repository](https://www.rvdata.us/) (R2R) programme. R2R marks each fileset as CC0 1.0 or Public Domain Mark. Every file matched its published MD5 value. No recording is stored in this repository.

| Vessel | Cruise | R2R filesets | Files |
|---|---|---|---|
| Armstrong | AR86-01 | [164144](https://doi.org/10.7284/164144), [164152](https://doi.org/10.7284/164152) | 192 |
| Armstrong | AR86-02 | [164186](https://doi.org/10.7284/164186), [164202](https://doi.org/10.7284/164202) | 249 |
| Atlantis | AT50-32 | [166696](https://doi.org/10.7284/166696) | 292 |
| Thompson | TN420 | [156969](https://doi.org/10.7284/156969), [156977](https://doi.org/10.7284/156977), [156978](https://doi.org/10.7284/156978), [156979](https://doi.org/10.7284/156979) | 48 |
| Revelle | RR2401 | [165313](https://doi.org/10.7284/165313), [165314](https://doi.org/10.7284/165314), [165315](https://doi.org/10.7284/165315), [165319](https://doi.org/10.7284/165319), [165316](https://doi.org/10.7284/165316) | 20 |
| Sally Ride | SR2410 | [160830](https://doi.org/10.7284/160830), [160845](https://doi.org/10.7284/160845), [160846](https://doi.org/10.7284/160846) | 18 |

The AIS logs were recorded by the [CaribeWave station in Vernon](https://github.com/caribewave/vessels-monitoring) on the Seine, France, and are published under CC BY 4.0. They contain messages from passing vessels. They are not own-ship recordings.

## Position and heading comparisons

Each session holds one pair of series in a time block that fits the core limits. The arrival window is 500 ms. Differences are distances between reported positions or circular heading differences. Positions are not corrected for antenna location.

| Cruise | Series | Sessions | Pairs | Median | 95th percentile | Maximum |
|---|---|---|---|---|---|---|
| AR86-01 | DPS112 GGA, C-Nav GGA | 9 | 339,500 | 13.21 m | 13.96 m | 15.97 m |
| AR86-01 | DPS112 GGA, C-Nav RMC | 9 | 339,499 | 13.21 m | 13.96 m | 15.97 m |
| AR86-01 | C-Nav RMC, C-Nav GGA | 9 | 339,568 | 0 m | 0 m | 0 m |
| AR86-02 | DPS112 GGA, C-Nav GGA | 11 | 439,266 | 12.79 m | 13.94 m | 21.16 m |
| AR86-02 | DPS112 GGA, C-Nav RMC | 11 | 439,274 | 12.79 m | 13.94 m | 21.16 m |
| AR86-02 | C-Nav RMC, C-Nav GGA | 11 | 439,404 | 0 m | 0 m | 0 m |
| AT50-32 | C-Nav RMC, C-Nav GGA | 25 | 1,041,693 | 0 m | 0 m | 0 m |
| TN420 | Gyro 1 HDT, Gyro 2 HDT | 20 | 742,312 | 0.09° | 0.19° | 1.02° |
| TN420 | C-Nav GGA, POS MV GGA | 29 | 782,330 | 28.33 m | 28.69 m | 33.07 m |
| RR2401 | Gyro HDT, Seapath 330+ HDT | 35 | 1,221,334 | 0.25° | 0.39° | 0.69° |
| RR2401 | GP-170 aft GGA, GP-170 forward GGA | 6 | 158,456 | 28.90 m | 31.97 m | 39.39 m |
| RR2401 | GP-170 aft GGA, Trimble GGA | 18 | 244,867 | 27.94 m | 36.40 m | 45.78 m |
| RR2401 | Trimble GGA, Seapath 330+ GGA | 23 | 489,778 | 7.13 m | 10.99 m | 16.81 m |
| SR2410 | Seapath 380+ 5 HDT, Seapath 380-R3 HDT | 55 | 1,979,162 | 0.03° | 0.09° | 0.30° |
| SR2410 | Seapath 380+ 5 GGA, Seapath 380-R3 GGA | 55 | 1,893,922 | 0.089 m | 0.128 m | 0.579 m |
| SR2410 | Hemisphere HDT, Seapath 380+ 5 HDT | 37 | 791,656 | 1.50° | 4.26° | 8.86° |
| SR2410 | Hemisphere GGA, Seapath 380+ 5 GGA | 37 | 791,658 | 32.07 m | 34.48 m | 38.10 m |

The table covers 400 sessions and 12,473,679 pairs. Pair counts, the bytes of the paired sentences and the time differences were identical in both calculations. The minimum, median and maximum differences agreed within 0.001 m or 0.001°. The [results file](../validation/results.json) adds exclusions and counts for windows of 100, 250 and 1000 ms.

## Repeat search

- Between different devices, 355 sessions gave no `sustained` or `partial` reading. The readings were `none` in 189, `coincident` in 146 and `different-formats` in 20.
- The longest coincidental run was 47 matching changes, between the two Seapath headings on SR2410. The `partial` reading starts at 60. The simulated sensors in [METHODS.md](METHODS.md) reached 34, so the margin on real data is smaller than the simulation suggests.
- A copy of the left series was added with a delay of 600 ms. It was reported as `sustained` at 600 ms in all 400 sessions. These copies were made from real sentences, but the delay was introduced by the script.

## AIS

The 20 logs hold 1,549,594 lines. The core inventory accepted 1,544,472 sentences, the same number as a separate checksum calculation. The core decoder and [pyais](https://github.com/M0r13n/pyais) 3.3.1 gave the same values for all 1,211,259 single-sentence position reports of types 1 to 3. One further message ends early and neither decoder returned a report. MC1 does not compare AIS positions, so this check covers inventory and decoding only.

## Jamming and spoofing tests

SimulaMet recorded two receivers on one node during [Jammertest 2025](https://huggingface.co/datasets/SimulaMet/gnss-nmea-jammertest25) in Norway and published the table under CC BY 4.0. The receivers were on land, not on a ship. The table holds decoded values, so GGA sentences were rebuilt from it. Test times come from the [authors' schedule](https://github.com/simula/icl-gnss26), which is a plan and not a log of transmissions.

The core result equalled the separate calculation in all 76 sessions, with 61,947 pairs. The core has no rule that reports an attack. The marks below belong to this check. They were fixed before any test interval was compared.

| Session | Sessions | Distance mark | Loss mark | Either mark |
|---|---|---|---|---|
| Quiet, 15-minute blocks | 27 | 3 | 0 | 3 |
| Jamming tests | 14 | 3 | 2 | 3 |
| Spoofing tests | 35 | 14 | 25 | 29 |

A distance mark means that the 95th percentile of the distance between the receivers exceeds the 99th percentile of the quiet pairs that day. A loss mark means that fewer than 90% of the seconds gave a pair.

- **Agreement is not evidence of a correct position.** In test 2.1.2 on 17 September both receivers reported 70° N 10° E, 244 km away from the site. They agreed with each other to a median of 0.37 m, and neither mark was set. The repeat search found nothing, because the positions were not copies.
- **Disagreement can expose spoofing.** For most of tests 2.1.1 and 2.1.5 only one receiver was deceived. The median distance was 244 km.
- **The quiet blocks were not clean.** On 17 and 18 September some of them follow a spoofing test, and the receivers were still up to 170 m apart at the median. The limits for those days are therefore 194 m and 218 m.
- **A limit chosen after the first run changes the count.** With limits from the blocks before the first test of each day, the distance mark is set in 29 of 35 spoofing tests, 3 of 14 jamming tests and 7 of 27 quiet blocks. Do not use either limit as a detection threshold.
- One jamming test (1.1.21) was left out, as in the authors' own work. The node was also driven between places, so a large shift alone does not prove spoofing.

The [result file](../validation/attack-results.json) lists every session.

## Clock offsets on the ships

TU1 was run on 84 sessions, one per position feed and day of the six cruises. An event is one GNSS fix. Clock A is the time printed in the sentence and clock B is the logger time. Up to 1,000 evenly spaced fixes were used per session. All offsets, bounds and states equalled a separate calculation.

| Cruise | Feed | Days | Arrival minus printed time, ms | Smallest compatible bound per day, ms |
|---|---|---|---|---|
| AR86-01 | DPS112 | 5 | 396 to 722 | 75 to 137 |
| AR86-01 | C-Nav | 5 | 391 to 701 | 82 to 107 |
| AR86-02 | DPS112 | 6 | 692 to 1322 | 79 to 144 |
| AR86-02 | C-Nav | 6 | 777 to 1337 | 80 to 103 |
| AT50-32 | C-Nav | 13 | 509 to 565 | 16 to 26 |
| TN420 | C-Nav | 11 | -3146 to 208 | 77 to 1672 |
| TN420 | POS MV | 11 | -3092 to 340 | 83 to 1667 |
| RR2401 | GP-170 aft | 3 | 931 to 2120 | 433 to 584 |
| RR2401 | GP-170 forward | 3 | 935 to 2703 | 884 |
| RR2401 | Trimble | 3 | 2 to 14 | 6 |
| RR2401 | Seapath 330+ | 3 | -6 to 1 | 2 to 3 |
| SR2410 | Seapath 380+ 5 | 5 | -2 to 8 | 1 to 4 |
| SR2410 | Seapath 380-R3 | 5 | -6 to 7 | 2 to 6 |
| SR2410 | Hemisphere | 5 | 105 to 193 | 32 to 44 |

- **TN420 has a drifting logger clock.** Both feeds arrive up to 3.1 s before the time they print. A sentence cannot arrive before its fix, so the logger clock was behind. On ten of the eleven days no constant offset fits within 500 ms.
- **Delay depends on the device.** On RR2401 the Trimble and Seapath arrive within 14 ms of the printed time. The two GP-170 feeds arrive 0.9 to 2.7 s after it on the same logger. This explains why arrival pairing joined different fixes there.
- **The bound is an assumption.** No independent error bound is known for these recordings. The table shows what would fit. It does not measure clock accuracy. An offset contains device delay, transmission and clock error together.

The [result file](../validation/clock-results.json) lists every day.

## Known errors added to ship recordings

This check asks which errors the exported figures would show, and from what size. Known errors were added to real recordings, so the result is semi-synthetic. It covers the 12 pairs of different devices that send the same sentence type.

For each pair, 30 windows of 10 minutes from the first half of the voyage set the normal range. Another 30 from the second half were then tested, first untouched and then with each error on one of the two series. A window is flagged when any of these leaves the range:

- the median or maximum difference, or the median time difference
- the number of pairs, if it falls below the lowest normal value
- the repeat reading, if it is `sustained` or `partial`

The core has no such alarm. This rule belongs to the check. The rule, the error sizes and the windows were fixed before the first run and were not changed afterwards.

The table gives the smallest tested size from which at least 95% of the windows were flagged, at that size and every larger one. "None" means that no tested size reached this. The largest tested sizes were 200 m or 10° for an offset, 500 m or 10° for a drift over the window, 300 s for a freeze, 5 s for a delay and 60% for loss.

| Cruise | Series | Untouched windows flagged, of 30 | Offset | Drift | Freeze | Delay | Loss |
|---|---|---|---|---|---|---|---|
| AR86-01 | Position: DPS112, C-Nav | 7 | 10 m | 10 m | 30 s | 2 s | 60% |
| AR86-02 | Position: DPS112, C-Nav | 0 | 50 m | 20 m | none | none | 60% |
| TN420 | Position: C-Nav, POS MV | 3 | 50 m | 20 m | none | none | none |
| RR2401 | Position: GP-170 aft, GP-170 forward | 5 | 20 m | 50 m | none | none | 30% |
| RR2401 | Position: GP-170 aft, Trimble | 5 | 100 m | 100 m | none | none | 30% |
| RR2401 | Position: Trimble, Seapath 330+ | 7 | 20 m | 20 m | none | none | 10% |
| SR2410 | Position: Seapath 380+ 5, Seapath 380-R3 | 7 | 1 m | 10 m | 30 s | 0.1 s | 60% |
| SR2410 | Position: Hemisphere, Seapath 380+ 5 | 14 | 100 m | 20 m | 30 s | 1 s | 10% |
| TN420 | Heading: Gyro 1, Gyro 2 | 10 | 0.5° | 0.5° | 30 s | 1 s | 30% |
| RR2401 | Heading: Gyro, Seapath 330+ | 5 | 0.5° | 0.5° | 30 s | 2 s | 10% |
| SR2410 | Heading: Seapath 380+ 5, Seapath 380-R3 | 8 | 0.5° | 0.5° | 30 s | 0.1 s | 10% |
| SR2410 | Heading: Hemisphere, Seapath 380+ 5 | 6 | 5° | 10° | none | none | 10% |

- **False flags are common.** 48 of 240 untouched position windows and 29 of 120 untouched heading windows were flagged. The range comes from 30 windows and has six limits, so chance alone could explain up to about 19%. A window outside the earlier range is a reason to look, not a finding.
- **An error shared by both sensors stays invisible.** Both positions were moved by 100 m and by 10 km, and both headings by 10°. No additional window was flagged.
- **A frozen position is often missed.** A freeze of 30 s was flagged in 177 of 240 position windows and a freeze of 5 minutes in 206. A held position differs little when the ship hardly moves.
- **A delay of one second can hide.** It was flagged in 130 of 240 position windows, fewer than a delay of 0.5 s with 179. MC1 then pairs a sentence with a neighbouring one, and the time difference looks normal again.
- **The repeat search found copies and nothing else.** It found all 360 exact copies, all 360 with 10% of the sentences lost and 330 of 360 with ±20 ms of jitter. The 30 misses are all in the Trimble and Seapath pair. It gave no `sustained` or `partial` reading in any window without a copy.
- **A shortened copy escapes the repeat search.** With the last digit removed, it found 0 of 360. The other figures flagged all of these windows, because they no longer matched the earlier range.

These sizes apply to these sensors on these voyages. They are not error rates for other ships. Real faults can look different from the added ones. The [result file](../validation/faults-results.json) lists every size, pair and flag.

A separate program read 396 logs again: one window per pair, untouched and with every error. Each added error had the stated size, and the core figures equalled a separate calculation. The remaining windows were not read again.

## A merchant ship

The ship is a 200 m bulk carrier in service. Her name is left out, because the project asks for that. Seoul National University hosts the project that records her data, and the Lloyd's Register Foundation sponsors it. A [public sample](https://github.com/JunghyunKimKR/realship-data) of 15 November 2025 holds 275 seconds of sentences from the open North Pacific, for research and development only. The full recordings need an application and were not used.

The core read all 25,605 lines without a checksum error. A separate calculation gave the same pairs, sentence bytes, time differences and distances.

| Series | Pairs | Median | 95th percentile | Maximum | Repeat reading |
|---|---|---|---|---|---|
| Gyro HDT, INS THS | 275 | 0° | 0.4° | 0.5° | `different-formats` |
| Gyro HDT, ECDIS THS | 275 | 0° | 0.4° | 0.5° | `different-formats` |
| INS THS, ECDIS THS | 355 | 0° | 0.1° | 0.4° | `partial` |
| GPS GGA, INS GGA | 232 | 5.91 m | 6.44 m | 6.44 m | `none` |
| GPS RMC, INS RMC | 229 | 5.91 m | 6.44 m | 6.44 m | `none` |

The device names follow the talker codes HE, IN, EI and GP. The second question was whether these devices confirm each other.

- **The three headings most likely come from one gyro.** All 916 INS headings and all 546 ECDIS headings with a gyro sentence in the 2 s before repeat a value from that time. With gyro values that are 10 to 60 s older the share is 3% to 7%. As a control, one gyro of TN420 was traced to the other in 2,890 blocks of the same length. The median share was 33% and the highest 79%. The two gyros of TN420 also differ by a small angle, which lowers their share.
- **The INS positions most likely come from the two GPS receivers.** Each of the 549 INS positions arrives within 50 ms of a GPS sentence with the same fix time, altitude and HDOP.
- **The INS hides the distance between the receivers.** For the same fix time the two GPS positions are 9.27 m apart at the median. The two INS positions are 0.48 m apart. The INS probably moves each position to a common point of the ship.
- **The repeat search found one of the three heading links.** It read `partial` for INS and ECDIS, with 75 matching changes in a row. It could not test the gyro against the others, because they send another sentence type. The [relay search](RELAY.md) was written after this check and finds these links.
- **Both GPS receivers use the talker GP.** The log does not name the input, so the core holds them as one series. 317 of 549 GPS GGA sentences found no unique partner.

**The two receivers can be told apart by the place of their antennas.** The log gives these places as 8.7 m apart across the ship and 2.8 m along it. With the gyro heading, the two positions of one fix time were 8.08 to 9.16 m apart across and 2.95 to 3.85 m along, at all 274 fix times with two positions. The one on the starboard side was always the one further forward. This fits the log if it counts to starboard and from the stern, which it does not say. The order in which they arrive does not help, because it changed 129 times. The tools do not separate them yet. The report compares them as one sender and says that the series may hold more than one device. This rests on less than five minutes on a steady course. [receivers.py](../validation/receivers.py) repeats it, and also shows that the import now reads this log directly.

Agreement between these displays is therefore not three separate confirmations. The wiring of the ship is not published, so the shared source is an inference from the values. The provider of the data was asked and could not confirm it, because the display or a device that collects the sensors may process the heading. The tracing rules came from a first look at this log. The comparison with older values and separate gyros was fixed before it was run. The sample is too short, and the course too steady, to measure error rates. The [result file](../validation/merchant-results.json) holds totals only.

## A voyage data recorder and a collision

Two published recordings come from ships in service. The names of the ships are left out, so the sources are not linked. The [result file](../validation/recorders-results.json) holds the digests, by which someone who has the files can recognise them. Neither states a licence. They were only read, and nothing of them is stored here.

- **A container ship, 12 hours, 2014.** The text files that the software of her voyage data recorder wrote, published by a newsroom.
- **A towing vessel, 1 hour, 2020.** The recording of her chart program, published in the file of an accident investigation. During this hour she collided with another vessel. It is **the first recording of a real accident** on which the report was used.

A separate Python program read every line and record again. The number of messages of each sender, the interruptions of more than 10 s and the typical clock differences were equal. Every change of heading in the report was found in the lines at the stated time. Whether a change is missing in the report was not checked here.

| | Recorder | Chart program |
|---|---|---|
| Lines or records | 962,525 | 85,742 |
| Heading and position messages used | 84,395 | 14,350 |
| Interruptions | None | One, of 50 s |
| Clock minus UTC, typical | −0.5 s on the first day, −1.1 s on the second | +1.3 to +1.5 s |
| Changes of heading | 13 | 30, in two messages that follow each other |

- **The recorder could not be read before.** Its lines name a channel after the time. The [import](IMPORT.md#supported-lines) now reads this layout. The logs were equal to those of the separate program byte for byte, and every line had the right place in the original file.
- **The tools do not read the file of the chart program.** The check turns it into a text log. Its layout was worked out from this one file, which is too little to offer it as an import.
- **The page showed the minutes around the collision:** the turns, the loss of speed after it and the line of each message. It does not name a cause, and the report was not compared with the findings of the investigation.
- **Two sentences were misleading and were changed.** The compass marked its heading as estimated for 50 s, in one of its two messages only. The report called this an interruption, although the messages kept coming. It now gives the number of messages without a usable value. It also said that no two senders gave the same quantity, although two messages of one compass did. It now says that these count as one sender.
- **Neither recording holds messages of the rudder or the engine.** For these the report is still checked with synthetic recordings only.

## What the recordings showed

- **Logger clock.** On AR86-02 a few lines carry an hour field that is one hour behind, and some carry second 60. The core refuses a block when time runs backwards. It excludes lines with second 60 and counts them.
- **Arrival is not fix time.** MC1 pairs by arrival. On RR2401 every pair of the aft GP-170 and the Trimble joined different GNSS fixes. The median was 27.94 m by arrival and 25.43 m when matched by reported fix time. Check the reported times before reading a distance as a position error.
- **Unsupported fix quality.** On SR2410, 85,240 GGA sentences reported a fix quality that the core does not accept. They are counted as exclusions.
- **Constant offsets.** Medians of 7 to 32 m between receivers on one ship can come from antenna separation. The recordings used here do not settle the cause.

## Adaptations and limits

- Logger prefixes were rewritten to ISO time with a label. The logger clock was taken as UTC. Sentence bytes were not changed.
- Lines with an hour one hour behind were removed before the comparison and counted. The unedited blocks were also run, and the core refused them.
- Only the two compared sentence types were kept in each session.
- The acceptance rules for the ship comparisons were fixed before the first run. The AIS script was adjusted twice after its first runs: once for the message that ends early and once for a file with a different time prefix.
- The rules for the jamming and clock checks were also written down before those runs. The limit from the early blocks was added afterwards.
- Wiring maps, TU1 steering and AIS comparison were not tested on real recordings. Captures of a bridge network were tested on the [networks of small craft](IMPORT.md#how-the-capture-import-was-checked) only. The two layouts of FURUNO recorders were tested on synthetic files only.
- Five research vessels, 275 seconds from one merchant ship, 12 hours from a second and one hour from a towing vessel do not represent other ships, sensors or recorders. The figures are not error rates.

## Run it again

You need Node.js 22 or later, Python 3.11 or later, `curl`, numpy and about 13 GB of free space. The work directory must be outside the repository. The `ais.py` step also needs pyais 3.3.1 and a clone of the station repository at the commit named in [sources.json](../validation/sources.json).

~~~sh
cd validation
python3 -B fetch.py ../../field-work
python3 -B convert.py ../../field-work
find ../../field-work/log -name '*.log' -o -name '*.unedited' | xargs -P 3 -n 4 node core.mjs ../../field-work
python3 -B check.py ../../field-work
python3 -B ais.py ../../vessels-monitoring
python3 -B clock.py ../../field-work
python3 -B faults.py ../../field-work
python3 -B attack.py ../../field-work
python3 -B merchant.py ../../field-work
python3 -B relay.py ../../field-work
python3 -B receivers.py ../../field-work/merchant/original.log
python3 -B recorders.py FOLDER_OF_VDR_FILES RECORDING.cevdr
~~~

`check.py` and `ais.py` write `results.json`. `clock.py`, `faults.py`, `attack.py`, `merchant.py` and `relay.py` write their own result files. `faults.py` runs `faults.mjs` on four pairs at a time and took about 5 minutes on four cores. `attack.py` downloads its table and does not need the ship recordings. `merchant.py` takes 0.3 MB out of the published sample and needs the TN420 gyro files. `recorders.py` needs the two recordings above, which it does not download. `relay.py` needs its log and took about 4 minutes on four cores. Every check stops at the first difference. The run used Node.js 22.24.0, Python 3.13.18 and numpy 2.5.3 on Linux. Continuous integration does not repeat it because of the download size.
