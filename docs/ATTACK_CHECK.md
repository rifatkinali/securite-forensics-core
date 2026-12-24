# Check with an attacker who writes to a controller

[Overview](../README.md) · [Commands before an event](NETWORK.md) · [Limitations](LIMITATIONS.md)

The main question of the [network report](NETWORK.md) is whether a command came over the network before an event, and from which computer. Until now this was checked with synthetic captures only. This page describes a check with published recordings of real devices. **The plan was committed before the tool was run on them for the first time.** The result is below it.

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

Not run yet.
