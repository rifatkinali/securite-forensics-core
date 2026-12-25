# Commands before an event

[Overview](../README.md) · [One-page report](REPORT.md) · [Prepare a recording](IMPORT.md) · [Limitations](LIMITATIONS.md)

An engine stops, a valve closes or a ship loses power, and it looks like a fault. If the control network was recorded, one question can be answered from the recording. Was a command sent over the network before the event, and which computer sent it?

This report lists the commands, the new computers, the cut connections and the devices that fell silent around the event. **It does not say whether the cause was an attack or a fault.** It shows what the network carried, so that a specialist knows where to look.

![A report on a synthetic capture in which an unknown computer stops the propulsion](figures/network.png)

*A synthetic capture with the log of the bridge and the list of the ship. A computer that is not on the list looks for devices and then sets register 1 of the propulsion from 1 to 0. The shaft slows down at about the same time, and the clocks do not tell which came first. Run `node examples/network.mjs --stranger` to print this page.*

## Run it

Drop the capture on the [browser page](REPORT.md#in-the-browser) and enter the time of the event, or use the command line:

~~~sh
node tools/network.mjs --out=../case-03/network.html --at=2026-03-14T22:16:00Z ../captures/engine_00001.pcapng ../captures/engine_00002.pcapng
~~~

It reads PCAP and PCAPNG captures. Give all files of one recording point together. The time is that of the computer that made the capture, with `Z` or the offset of the ship. The report must be written outside the repository, and an existing file is never replaced. `--json` prints all results instead of the page.

Two more files make the report say much more. Both are optional.

- `--ship=LIST.txt` is [the list of the ship](#the-list-of-the-ship). It tells which computers may give commands and what the registers do.
- `--log=PREPARED.log` is a [prepared log](IMPORT.md) of the bridge or of the voyage data recorder. The changes of engine, rudder and alarms then appear on [one time line](#one-time-line) with the commands. Repeat it for each log and for each part of a divided log.

On the browser page choose the capture and all logs at the same time, enter the time of the event, and then choose the list.

## How to read it

The first bold sentence is one of these:

| Sentence | Meaning |
|---|---|
| Commands were seen that had not been given earlier | A new sender, a new place in a device, a new value, a first acceptance after a refusal or a much higher rate before the event |
| No unusual command was seen, but other unusual things happened | A computer spoke to a control device for the first time, many new addresses appeared, one computer tried many devices or ports, or two network cards claimed one address |
| Only commands were seen that had also been given earlier | The usual computers gave the same commands as before |
| The usual computers gave commands to the usual places | The same, but some values always change, some values came in a new combination, or some content was not compared. The page says which |
| No command was seen | The capture holds control messages, but no command in this time |
| The recording begins too late | Less than 10 minutes were recorded before the event, so usual and unusual cannot be told apart |
| No control messages that this tool can read | The capture holds another protocol, or it was made at the wrong place |

A command is a message that writes, restarts or silences a device, and every message with a code that the standard does not define. Makers use such codes to load programs or to stop a controller. Each row gives the sender, the device, the place in its memory, the value before and after, the answer and the packet number. What is new in a row has its own time and packet. The value before is the last one that the capture shows, by a command or by an answer to a question. The device may have changed it since.

Commands after the event are listed in the same way. What is new among them is also named at the top, because a time that a person enters is often a little early.

**Read the sentence about what could not be read.** Packets inside a tunnel, damaged packets, lost pieces, answers without their question and messages on another port can hide a command. The report counts them beside the first sentence and says whether some lie in the time around the event. Without this sentence nothing of that kind was found. A packet that was lost on a quiet connection has no exact time. The report then says that it may lie in the time around the event. Connections of other control protocols are named in a sentence of their own. If the recording computer counted packets that it missed, or if its clock went back, the page says so.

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

A gateway passes messages on to several devices, which share its address and have a unit number. Write the number after the address, such as `register, 10.10.0.20 unit 7, 1, Bilge pump`. If an address serves several units, an entry without a unit is not used, and the report says so. It also names addresses on the list that do not appear in the capture, because one of them may be mistyped.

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

A log that notes whole seconds only adds half a second. Several logs can be used together. The difference that was entered is used for all of them. The clock of one part is used for the other parts of the same recording, with one second more of uncertainty, but never for another log. Files that were put together by the import count as one recording with one clock. A log whose clock is not known has its own table, and its changes are not put in one order with the others.

For a change of rudder, shaft, propeller or thruster the report looks back 30 s, for a command on the network and for an order on the bridge. Orders are looked for in all logs. It names the last one of each, or says one of these:

| Text | Meaning |
|---|---|
| no command on the network, no order recorded | The capture, or a log with orders, covers all of the 30 s, and there was none |
| at about the same time, which came first is not known | The two are closer than the interval of the messages in the log or the doubt of the clocks. A change begins somewhere between the last message with the old value and the first with a new one, and one message may be missing. A value that moves only slowly began to move before its change can be seen, and the report allows for that |
| no change of a switch, but commands to places that always change | Only settings such as a speed were sent |
| only commands that repeat a value | The same command is sent again and again. A repeat after a longer time counts as a command, unless the device still had the value |
| the capture or the log does not cover all of this time | It cannot be told |
| some packets of this time could not be read | The same |
| the capture missed packets, perhaps in this time | The same. A connection has a gap, and the missing packet lies somewhere in it |
| orders are not in the log | No log holds messages with orders |

Some systems send an order only when it changes. It then counts from the message with the new value, also when it is the only one in the log.

A command that was refused does not count, but it is mentioned. A command that surely came after the change had begun is named as later. Of the commands only changes of switches are listed in the table. A value that always changes, such as a speed setting, is left out unless it leaves its range, and so is a switch with more than ten changes.

The report also says which part of the time no log covers, and when the messages of a rudder, shaft or thruster end before the log does. **A change in such a part is not shown.** A value that differs between the end of one part or log and the beginning of the next is shown as a change, if both clocks are known or both are parts of one recording. A slow change that lies across the border of two parts can be missed when each half is too small to count.

**One thing after the other is not cause and effect.** An engine can stop by itself in the same second.

## What each sign fits

The last table lists the signs around the event and three explanations: someone on the network, a fault or loss of power, and the crew or work on board. A filled mark means that the explanation fits directly. An open mark means that it fits only together with something that the recordings do not show, for example a command that did not pass this place. The marks are fixed in [timeline.mjs](../tools/timeline.mjs), are judgements of the author and were not tested on real events. They are not added up, and the page gives no verdict.

The question “malfunction or attack?” and the checks for recent maintenance, for a known normal state and for one time line follow [NIST IR 8428](https://doi.org/10.6028/NIST.IR.8428). Showing the signs of a failure beside those of an attack follows the [work on floodgates](https://doi.org/10.1186/s42400-021-00086-6) by Chockalingam and others. Their model gives probabilities from interviews with experts. This report does not, because no such numbers exist for ships.

## Siemens S7

Controllers of the types S7-300 and S7-400 use S7 messages on port 102. Newer ones can use them too. The report reads them like Modbus and names a place as Siemens does.

| Command | Shown as |
|---|---|
| Write a value | The place, such as `DB1.DBX0.3`, `MW10` or `Q4.0`, with the value before and after |
| Stop or start the controller | The command. A stop is also named in *At a glance*, because everything that the controller drives can then stop |
| Load, delete or activate a part of the program | The name of the block. The content of the program is not compared |
| Set the clock, force a value, erase the memory | The command |
| Give a password, or a message whose meaning is not known here | The command. The content of a password is not shown |

- **Not read.** S7-1200 and S7-1500 use a newer protocol (S7comm-plus) with their own engineering software. Its messages, encrypted messages and IEC 61850 on the same port are counted and named, not opened. If the page names them, a command may be hidden there.
- **One address can hold several controllers** in one rack. The report does not tell them apart.
- In the list of the ship, write the place as in the report: `register, 10.10.0.11, DB1.DBW20, Speed setting`. The German letters E and A are read as I and Q.

## The rules

[network.mjs](../tools/network.mjs) holds them.

- **Time.** The report covers 10 minutes before the event and 5 minutes after it. In a short recording it takes the second half of the time before the event. The recording before that shows what is usual, and at least 5 minutes of it are needed.
- **New sender and place.** A computer that gave no command before, a place that received none, and a place that received commands only from other computers.
- **New value.** Every register and every output is compared by itself, also inside a message that writes many. An output is always a switch. A register that had up to three values before is treated as a switch too, and any other value is new. A value that always changes, such as a temperature, is only noted when it leaves its earlier range by the full width of that range. A setting that changes seldom can therefore be marked although it is usual.
- **Accepted for the first time.** The device refused this command before and accepts it now.
- **Messages of a maker.** The content of a code that the standard does not define is not known. Two messages are of one kind when the code and the first byte after it agree. For code 90 this byte is a session number, so the next one is taken. A new kind is marked, unless the first byte always changes. A new content of a known kind is not marked. The page then says that the content was not compared, and shows the bytes.
- **CANopen messages** (code 43, kind 13) can read or write. The byte that is thought to tell them apart is compared, not the content.
- **Records of a file** (code 21) are compared by file, record and value.
- **Higher rate.** At least ten commands, and five times as many per minute as before.
- **Silent device.** No message for 10 s, or for five of the interval that 90% of its messages keep. A computer that was never asked anything is said to have stopped sending, not answering. Devices that stop within 5 s of each other are listed together, because a loss of power or of the network can look like that. A pause of the whole capture is listed once and not blamed on the devices.
- **New addresses.** Fifty within a minute, after the first minute of the capture.
- **Search.** Ten different ports or devices tried within a minute.
- **Numbers in two registers.** Each register is compared by itself. When a number with a sign goes below zero for the first time, its first register takes a new value and is marked.
- **Combinations.** If every value of a block was sent before, but not together, nothing is marked. The page says so.
- **Connections.** When packets are missing, the reading waits up to 3 s for them and then goes on at the next complete message, and the gap is counted. A packet is a repeat only if its bytes were read before. Any other packet that is behind, or that comes after five quiet minutes, begins a new connection on the same ports. If a packet comes twice with different content, both are read and the page says so, because the capture does not show which one the device took.
- **Answers that leave the result open.** A Modbus device can say that it is still working (code 5), and a gateway that the device behind it did not answer (code 11). These are not refusals.

## What it cannot tell

- **An intruder on the usual computer looks like the crew.** If someone takes over the computer that always gives the commands, and sends a usual value, nothing is marked.
- **A technician looks like an intruder.** Service work, remote support and a replaced device all bring new addresses and new commands. The work records in the list of the ship help here, as far as they are complete.
- **It sees one place.** A command from a local panel, a wire, a USB stick or a program inside the device does not pass the network. In a network with switches a computer sees only part of the traffic unless the switch copies it.
- **Only Modbus TCP on port 502 and S7 on port 102 are read.** Some gateways use another port. Messages there that look like Modbus or S7 are counted and named, but not read. Connections of EtherNet/IP, OPC UA, PROFINET and some others are counted by their port and not opened. Messages on a serial cable are not in a network capture.
- **An address is not a person.** It can be copied. If the ship uses the same addresses in two virtual networks (VLANs), the report reads them as one and says so. The report compares the time and the place, not the identity.
- **Most ships may have no such capture.** A voyage data recorder does not hold this traffic. Someone must have recorded the network before the event.

## How it was checked

**No capture from a ship was available.** The checks use published sets from laboratories. This page gives totals only.

| Set | Content | Files | Packets | Commands |
|---|---|---|---|---|
| [Cyber4OT](https://doi.org/10.5281/zenodo.15005190), CC BY-NC 4.0 | Two controllers and an operator station. Normal work, searches, and an attacker who cuts the connection of the controllers and connects to one of them | 96 | 4,255,816 | 25,007 |
| [Zero-SWARM](https://doi.org/10.5281/zenodo.15082260), CC BY 4.0 | One controller. Two normal recordings, one of them 7.6 hours long, and two that are described as flooding and as a port search | 4 | 3,178,757 | 526,783 |

**The scripts for these two sets are not in this repository**, so an outsider cannot repeat the numbers of this section with one command. The checks of S7 and [with an attacker](ATTACK_CHECK.md) have their scripts and totals in [validation](../validation).

**Reading.** The number of commands for every sender, device and code was equal to Wireshark 4.2.2 in all 100 files.

**S7.** The reading was compared with Wireshark 4.2.2 as well.

- A synthetic capture holds 3,000 questions with their answers and 6,096 commands of many kinds. Every command, answer and written value was equal.
- A capture made for an exercise in digital forensics, [“Panic on board”](https://fic.srs.epita.fr/2021/) published by EPITA, holds 1,963,085 packets and 29,018 S7 questions. The ship in it is invented. One computer sends a stop to six controllers, twice. Three accept it and three refuse. All 12 commands were equal, and the report names this computer as a new sender. Before S7 was read, the report said that the capture held no control messages.
- **No real capture with a written value, a loaded program or a changed clock was available.** These were checked with synthetic messages only. The exercise was known before the program was written, so it is not an independent test.

The totals are in the [result file](../validation/s7-results.json), and [s7.py](../validation/s7.py) repeats the check. The synthetic cases are in [test-s7.mjs](../tools/test-s7.mjs).

**The rules changed once.** The first rules were fixed before either set was read. They looked at commands only. In Cyber4OT the attacker sends no command. The attacker floods the network with 47,489 false addresses, cuts the connections and then only reads values. The first rules therefore showed only that two devices fell silent. They also needed 20 minutes before the event, more than any of these files has. With a shorter time they called normal, slowly changing process values new. The rules for first contacts, new addresses, cut connections and changing values were written after this, and the time needed before the event was shortened to 10 minutes. The report now shows the attack in the one file that is long enough, but this is **not an independent test**, because the rules were made with this file in view.

**False marks.** The changed rules were fixed before Zero-SWARM was read. At 24 moments spread over its long normal recording, nothing was marked. The counting of searches and doubled addresses in the first sentence was added later, and the repeat gave the same result. At 30 moments in two normal recordings of Cyber4OT nothing was marked either, but these had been seen before. Both are small installations with one controller in charge. A ship has more devices and more people at work, so more marks must be expected there.

**A review found wrong sentences.** On 24 December 2026 the program was reviewed with synthetic captures that were built to mislead it. Several sentences were wrong. A stop inside a message that writes many registers was not marked. The report said that there was no command although one was sent less than a second before the change, and it called a command “before” that came after the change had begun. It said that no command was seen without a word about packets that it could not open. Two logs or two parts of one log were not read together. The rules were changed after this review. A second reading of the changed program found more, such as “no order recorded” for a lever that sends only when it moves, and an answer to a command whose question was missing. The synthetic tests now hold these cases.

**The published sets were read again with the changed rules**, beside the earlier ones and at the same moments. Both sets had been seen before, so this shows what the change did and is not an independent test. It was not compared with Wireshark again.

- The number of commands for every sender, device and code was the same in all 100 files.
- At 24 moments of the long normal recording of Zero-SWARM and 30 moments of two normal recordings of Cyber4OT, the first sentence named nothing unusual, with both sets of rules. The weaker remark that a changing value left its earlier range appeared at 3 of these 54 moments before and at 16 now.
- Near the end of the 36 files that are long enough, commands were called new in 4 files before and in 8 now. In all 8 they are usual commands of the usual controller, so these are **false marks**. One of the 8 is a normal recording. Only 5 minutes were known there. In that time a process value had stood still or taken up to three values, and then it moved. A rule that leaves this out would also hide a real switch with several positions, so it was not changed. With little recording before the event, look at the values in the row before you read “new” as a sign.

**A real attacker who gives commands** is in three recordings of a third set, Data4Cyber. The plan for this check was written down before the tool was run on it, see [the plan and the result](ATTACK_CHECK.md). The report named the attacker as a new sender at all six moments chosen after the first command. At 35 of 41 moments it said what was planned. It also marked the usual computer once more than it should, when a number with a sign went below zero for the first time.

**A second review** in December 2026 found commands that were dropped without a word, for example after a jump of the packet numbers. [The list](REVIEW.md#the-control-network) names what was changed. After the change the exercise capture and 32 of 36 small captures of a laboratory gave the same results as before. The other four differ only in a new remark that the clock went back. **The three published sets above were not read again**, so their numbers belong to the version before.

**What was missed.**

- Of 65 port searches in Cyber4OT the 52 faster ones were listed. The 13 slowest ones stayed below ten ports a minute.
- None of the 10 searches for devices was listed. They use address messages, which the tool does not count as a search.
- The two attack files of Zero-SWARM contain only the two usual computers. No flood and no search is visible in them, so they could not be used to test this.

[A synthetic test](../tools/test-network.mjs) covers all kinds of requests, divided, repeated, reordered and missing packets, refused commands, new senders, places, values and rates, blocks of registers and outputs, messages of a maker, packets that cannot be opened, silent devices, pauses, several link layers and IPv6. The list of the ship and the common time line have [their own test](../tools/test-timeline.mjs). **No published set holds a control network, the bridge messages of the same event and a list of the allowed computers, so both were checked with synthetic recordings only.** None of the 99 laboratory captures that were read again for this holds messages of a time server, so that part was compared with Wireshark on a synthetic capture only. In these 99 captures the results of the older parts did not change. Of 36 errors put into copies of the program on purpose, the tests first missed nine. They were extended and now notice all 36. Of 62 errors put into the newer parts they first missed 21, and then noticed all 62. This was before the review, and it was not repeated for the changed rules.
