# Check with an attacker who writes to a controller

[Overview](../README.md) · [Commands before an event](NETWORK.md) · [Limitations](LIMITATIONS.md)

The main question of the [network report](NETWORK.md) is whether a command came over the network before an event, and from which computer. Before this check no recording held an attacker who gives commands, only one who searches, cuts connections and reads. This page describes a check with published recordings of real devices. **The plan was committed before the tool was run on them for the first time.** The result is below it.

## The recordings

[Data4Cyber](https://doi.org/10.5281/zenodo.24105329) (CC BY 4.0, by Sen and others) comes from a laboratory for electric grids. One computer controls the inverter of a solar plant and the inverter of a battery with Modbus TCP and reads several meters. It is not a ship. Each of the nine recordings is about 31 minutes long.

| Recording | What the attacker does |
|---|---|
| S0 | Nothing. Normal work |
| S1, S1-alt | Another computer writes to the solar inverter for 15 minutes |
| S2 | Another computer writes to the battery inverter, to the same registers with the same code as the usual computer |
| S3, S4, S5 | The attacker takes over addresses and changes the values of meters on their way. No command is sent |
| S6, S7 | False prices are sent by another way. By the description of the set they are not in the capture |

## What was known before

This is not a fully blind test. The recordings had been read with Wireshark 4.2.2 and with two small programs before the plan was written, so the address of the attacker, the number of writes and their times were known. The rules of the tool had been [changed](NETWORK.md#how-it-was-checked) shortly before, for other reasons and with synthetic captures. The people and programs that changed them were told not to use this set. One of the two programs had shown that S2 holds answers in two pieces, and this was mentioned in the notes that preceded the changes. The tool itself had never been run on any of these files.

## The plan

The rules, the moments and the points below are fixed in [writes.py](../validation/writes.py). They are not changed after the run. If the program needs a correction, the first result stays on this page.

**Reading.** In all nine recordings the number of write requests for every sender, device, unit, code, address and length, the number of accepted and refused answers, and the number of packets must be equal to Wireshark.

**Moments.** The time of the event is entered as an investigator would, and the points are judged by the program.

| Recording | Time entered | Expected |
|---|---|---|
| S1, S1-alt, S2 | 5 s and 5 min after the first write of the attacker | The first sentence says that new commands were seen. The attacker is marked as a new sender. Its first command has the packet and the time that Wireshark shows. It is not on the list of the ship. The usual computer is not marked |
| S1, S1-alt, S2 | 10 s before that write | Nothing unusual |
| S1, S1-alt, S2 | 14.5 min after it | **A miss is expected.** The attacker has been writing for longer than the 10 minutes that are looked at, so the first sentence should call its commands usual. Only the list of the ship should still show it |
| S3, S4, S5 | 60 s after a second network card claims an address | The first sentence names other unusual things, and the page names the addresses |
| S6, S7 | 60 s after the last false price | Nothing that points to the attack, because it did not pass this place |
| S0 | 24 moments, evenly from 620 s to the end | Nothing unusual. False marks are possible where little recording lies before the moment, see [the earlier counts](NETWORK.md#how-it-was-checked) |

The list of the ship holds one line, the usual computer, taken from the description of the set.

**What this can show.** Three recordings of one laboratory, with one attacker who comes from an address of its own, are not a rate of detection. An attacker on the usual computer stays invisible, and these recordings do not test that.

## Result

The tool of commit `faeec6c`, which also holds the plan, was run once on 24 December 2026 with Node.js 22.24.0, Python 3.13.18 and Wireshark 4.2.2. [The stored result](../validation/writes-results.json) is that run. Only the sentences of the page were taken out of it, because they name an address outside the laboratory.

**Reading: as planned.** In all nine recordings with 2,312,536 packets the 7,902 write requests, 2,080 of them from the attacker, their answers and the number of packets were equal to Wireshark.

**Moments: 35 of 41 as planned.** At the six moments that are not, one thing in the plan or in the tool was wrong.

| Recording | Moments as planned | What happened |
|---|---|---|
| S0 | 24 of 24 | Nothing was called unusual |
| S1, S1-alt, S2, after the first write | 5 of 6 | **At all six the first sentence named new commands and the attacker was marked as a new sender**, with the right packet, and not on the list. In S1-alt the usual computer was marked too, 5 s after the first write. This is a false mark |
| S1, S1-alt, S2, 10 s before | 0 of 3 | The plan was wrong. The report also looks at the 5 minutes after the time entered, so it already named the attacker as someone who came later. In S1-alt the same false mark appeared |
| S1, S1-alt, S2, 14.5 min after | 1 of 3 | In S1 the attacker's commands were called usual, as expected. In S1-alt and S2 they were still marked, for a higher rate and for a first acceptance after refusals |
| S3, S4, S5 | 3 of 3 | The report named the addresses that two network cards claimed |
| S6, S7 | 2 of 2 | Nothing pointed to the attack |

**The false mark.** About 7 minutes after the start of S1-alt the usual computer sent the battery a number below zero for the first time. The number has a sign and fills two registers. The first of them went from 0 to 65535, a value that was not sent before, and the report called it a new command. The rules before the last change did not mark it. This is the [known weakness](NETWORK.md#how-it-was-checked) with little recording before the event, and the change made it worse. The rule was not changed after this run.

**A wrong sentence.** In S2 the report said that the attacker's computer “stopped answering”. It had never answered anything. It had only stopped sending. The plan did not ask for this. It was found while the result was read. The words were corrected afterwards, and the repeated run gave the same stored result.

**A comparison that was not planned.** The rules before the last change were run at the same moments afterwards. They too named the attacker at all six moments after the first write. They were as planned at 37 of 41 moments, without the false mark, and they called the attacker's commands in S2 usual 14.5 minutes after the first write.

## What follows

- Enter the time when something **began**. The report looks at 10 minutes before the time that is entered. A new computer that gives commands for longer than that can be called usual, as in S1.
- The list of the ship showed the attacker at all nine moments of S1, S1-alt and S2 after its first write. It does not depend on how long the recording is.
- “New” next to a usual computer needs a look at the values, above all for numbers with a sign.
- These recordings are used up as a test. If a rule is changed because of them, they can no longer check it.

## Run it again

Download and unpack [the set](https://doi.org/10.5281/zenodo.24105329) outside this repository. You need Node.js 22 or later, Python 3.11 or later and `tshark` with `capinfos`. It takes about a minute on four cores.

~~~sh
python3 -B validation/writes.py ../data4cyber_dataset
~~~
