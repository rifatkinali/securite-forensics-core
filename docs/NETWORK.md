# Commands before an event

[Overview](../README.md) · [One-page report](REPORT.md) · [Prepare a recording](IMPORT.md) · [Limitations](LIMITATIONS.md)

An engine stops, a valve closes or a ship loses power, and it looks like a fault. If the control network was recorded, one question can be answered from the recording. Was a command sent over the network before the event, and which computer sent it?

This report lists the commands, the new computers, the cut connections and the devices that fell silent around the event. **It does not say whether the cause was an attack or a fault.** It shows what the network carried, so that a specialist knows where to look.

![A report on a synthetic capture in which an unknown computer stops the propulsion](figures/network.png)

*A synthetic capture with the log of the bridge and the list of the ship. A computer that is not on the list looks for devices and then sets register 1 of the propulsion from 1 to 0. The shaft slows down at about the same time. Run `node examples/network.mjs --stranger` to print this page.*

## Run it

Drop the capture on the [browser page](REPORT.md#in-the-browser) and enter the time of the event, or use the command line:

~~~sh
node tools/network.mjs --out=../case-03/network.html --at=2026-03-14T22:16:00Z ../captures/engine_00001.pcapng ../captures/engine_00002.pcapng
~~~

It reads PCAP and PCAPNG captures. Give all files of one recording point together. The time is that of the computer that made the capture, with `Z` or the offset of the ship. The report must be written outside the repository, and an existing file is never replaced. `--json` prints all results instead of the page.

Two more files make the report say much more. Both are optional.

- `--ship=LIST.txt` is [the list of the ship](#the-list-of-the-ship). It tells which computers may give commands and what the registers do.
- `--log=PREPARED.log` is a [prepared log](IMPORT.md) of the bridge or of the voyage data recorder. The changes of engine, rudder and alarms then appear on [one time line](#one-time-line) with the commands.

On the browser page choose the capture and the log at the same time, enter the time of the event, and then choose the list.

## How to read it

The first bold sentence is one of these:

| Sentence | Meaning |
|---|---|
| Commands were seen that had not been given earlier | A new sender, a new place in a device, a new value or a much higher rate before the event |
| No unusual command was seen, but other unusual things happened | A computer spoke to a control device for the first time, many new addresses appeared, one computer tried many devices or ports, or two network cards claimed one address |
| Only commands were seen that had also been given earlier | The usual computers gave usual commands |
| No command was seen | The capture holds control messages, but no command in this time |
| The recording begins too late | Less than 10 minutes were recorded before the event, so usual and unusual cannot be told apart |
| No control messages that this tool can read | The capture holds another protocol, or it was made at the wrong place |

A command is a message that writes, restarts or silences a device, and every message with a code that the standard does not define. Makers use such codes to load programs or to stop a controller. Each row gives the sender, the device, the place in its memory, the value before and after, the answer and the packet number.

**What a register does is not in the capture.** The yard or the maker has the list. Without it the report can only say that register 1 went from 1 to 0.

## The list of the ship

The capture alone cannot tell a computer of the crew from a foreign one. The ship can. Write a text or CSV file with one entry in each line, separated by commas or semicolons:

~~~text
computer, 10.10.0.2, commands, Engine control room
computer, 10.10.0.5, reads, Display on the bridge
device, 10.10.0.11, Propulsion control
register, 10.10.0.11, 1, Propulsion on or off (1 = on, 0 = off)
output, 10.10.0.12, 3, Cooling pump 1
work, 2026-03-14 09:00+03:00, 2026-03-14 12:30+03:00, any, Service visit of the maker
~~~

`node tools/network.mjs --list CAPTURE...` prints such a list to fill in, with the addresses and registers of the capture. **Fill it in from the drawings and the work records, not from the capture.** An address in the capture may be the foreign one. The browser page has a button for the same list.

The report then says whether every computer that gave a command may do so, and whether work was noted at that time. This also works when the recording is too short to know what is usual. The list is used as given. The report prints its digest and does not check whether the list is right.

## One time line

Two recordings have two clocks, and either may be wrong by seconds or by hours. The order of two events depends on that, so the report first compares the clocks.

| Clocks | How it is found out | Uncertainty |
|---|---|---|
| Both compared with UTC | The capture through the answers of a time server (NTP) in it, the log through its position messages, see [the clock check](REPORT.md) | About 2 s |
| Difference entered | `--clock=+7` when the capture is 7 s ahead of the log | About 1 s |
| Same clock | `--clock=same` when one computer recorded both | None |
| Unknown | At least three answers of a time server within 1 s, or a steady offset of the log, are missing | No order is given between the two recordings |

For a change of rudder, shaft, propeller or thruster the report looks back 30 s, for a command on the network and for an order on the bridge. It names the last one of each, or says that none was recorded, that the orders are not in the log, or that the capture does not cover that time. Of the commands only changes of switches are listed. A value that always changes, such as a speed setting, is left out unless it is new, and so is a pulse of more than ten changes.

**One thing after the other is not cause and effect.** An engine can stop by itself in the same second.

## What each sign fits

The last table lists the signs around the event and three explanations: someone on the network, a fault or loss of power, and the crew or work on board. A filled mark means that the explanation fits directly. An open mark means that it fits only together with something that the recordings do not show, for example a command that did not pass this place. The marks are fixed in [timeline.mjs](../tools/timeline.mjs), are judgements of the author and were not tested on real events. They are not added up, and the page gives no verdict.

The question “malfunction or attack?” and the checks for recent maintenance, for a known normal state and for one time line follow [NIST IR 8428](https://doi.org/10.6028/NIST.IR.8428). Showing the signs of a failure beside those of an attack follows the [work on floodgates](https://doi.org/10.1186/s42400-021-00086-6) by Chockalingam and others. Their model gives probabilities from interviews with experts. This report does not, because no such numbers exist for ships.

## The rules

[network.mjs](../tools/network.mjs) holds them.

- **Time.** The report covers 10 minutes before the event and 5 minutes after it. In a short recording it takes the second half of the time before the event. The recording before that shows what is usual, and at least 5 minutes of it are needed.
- **New value.** A place that had up to three values before is treated as a switch, and any other value is new. A value that always changes, such as a temperature, is only noted when it leaves its earlier range by the full width of that range.
- **Higher rate.** At least ten commands, and five times as many per minute as before.
- **Silent device.** No message for 10 s, or for five of the interval that 90% of its messages keep. Devices that stop within 5 s of each other are listed together, because a loss of power or of the network can look like that. A pause of the whole capture is listed once and not blamed on the devices.
- **New addresses.** Fifty within a minute, after the first minute of the capture.
- **Search.** Ten different ports or devices tried within a minute.

## What it cannot tell

- **An intruder on the usual computer looks like the crew.** If someone takes over the computer that always gives the commands, and sends a usual value, nothing is marked.
- **A technician looks like an intruder.** Service work, remote support and a replaced device all bring new addresses and new commands. The work records in the list of the ship help here, as far as they are complete.
- **It sees one place.** A command from a local panel, a wire, a USB stick or a program inside the device does not pass the network. In a network with switches a computer sees only part of the traffic unless the switch copies it.
- **Only Modbus TCP is read.** Connections of S7, EtherNet/IP, OPC UA, PROFINET and some others are counted by their port and not opened. Messages on a serial cable are not in a network capture.
- **An address is not a person.** It can be copied. The report compares the time and the place, not the identity.
- **Most ships may have no such capture.** A voyage data recorder does not hold this traffic. Someone must have recorded the network before the event.

## How it was checked

**No capture from a ship was available.** The checks use two published sets from laboratories. This page gives totals only.

| Set | Content | Files | Packets | Commands |
|---|---|---|---|---|
| [Cyber4OT](https://doi.org/10.5281/zenodo.15005190), CC BY-NC 4.0 | Two controllers and an operator station. Normal work, searches, and an attacker who cuts the connection of the controllers and connects to one of them | 96 | 4,255,816 | 25,007 |
| [Zero-SWARM](https://doi.org/10.5281/zenodo.15082260), CC BY 4.0 | One controller. Two normal recordings, one of them 7.6 hours long, and two that are described as flooding and as a port search | 4 | 3,178,757 | 526,783 |

**Reading.** The number of commands for every sender, device and code was equal to Wireshark 4.2.2 in all 100 files.

**The rules changed once.** The first rules were fixed before either set was read. They looked at commands only. In Cyber4OT the attacker sends no command. The attacker floods the network with 47,489 false addresses, cuts the connections and then only reads values. The first rules therefore showed only that two devices fell silent. They also needed 20 minutes before the event, more than any of these files has. With a shorter time they called normal, slowly changing process values new. The rules for first contacts, new addresses, cut connections and changing values were written after this, and the time needed before the event was shortened to 10 minutes. The report now shows the attack in the one file that is long enough, but this is **not an independent test**, because the rules were made with this file in view.

**False marks.** The changed rules were fixed before Zero-SWARM was read. At 24 moments spread over its long normal recording, nothing was marked. The counting of searches and doubled addresses in the first sentence was added later, and the repeat gave the same result. At 30 moments in two normal recordings of Cyber4OT nothing was marked either, but these had been seen before. Both are small installations with one controller in charge. A ship has more devices and more people at work, so more marks must be expected there.

**What was missed.**

- Of 65 port searches in Cyber4OT the 52 faster ones were listed. The 13 slowest ones stayed below ten ports a minute.
- None of the 10 searches for devices was listed. They use address messages, which the tool does not count as a search.
- The two attack files of Zero-SWARM contain only the two usual computers. No flood and no search is visible in them, so they could not be used to test this.
- No published capture was found in which an attacker sends a command to a controller and that could be used without registration. This case, the main one of this report, was checked with synthetic captures only.

[A synthetic test](../tools/test-network.mjs) covers all kinds of requests, divided, repeated, reordered and missing packets, refused commands, new senders, values and rates, silent devices, pauses, several link layers and IPv6. The list of the ship and the common time line have [their own test](../tools/test-timeline.mjs). **No published set holds a control network, the bridge messages of the same event and a list of the allowed computers, so both were checked with synthetic recordings only.** None of the 99 laboratory captures that were read again for this holds messages of a time server, so that part was compared with Wireshark on a synthetic capture only. In these 99 captures the results of the older parts did not change. Of 36 errors put into copies of the program on purpose, the tests first missed nine. They were extended and now notice all 36. Of 62 errors put into the newer parts they first missed 21, and now notice all 62.
