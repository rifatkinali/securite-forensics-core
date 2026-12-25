# Review of December 2026

[Overview](../README.md) · [Limitations](LIMITATIONS.md)

Four AI agents searched the software for faults in December 2026, each with its own subject: the claims and first use, the import and the report, the control network, and security with privacy. They had no part in writing the code, but they are the same kind of tool that helped to write it. **This is not an approval by a surveyor, a laboratory or a security company, and none has checked the software.** Serious findings were tried again before a correction, and each correction has a test where one was possible.

## Wrong or missing statements that were corrected

| Finding | Now |
|---|---|
| A sender that never gave a usable value was missing, and the page said that nothing was interrupted | It is named with the reason |
| Dates such as 02/11/2024 were read with the month first, with only a remark at the end | The order is asked for if the files do not show it |
| One wrong engine speed hid all real changes of the engine | The limit follows values that three messages in a row reached |
| Packets that the core cannot read were dropped without a word, unless `--text` was given | The import and the report count them |
| Channels of one logger file that were slightly out of order lost a whole device | Each channel has its own order |
| One line with a time far ahead cost all lines after it | Only that line is set aside |
| A clock that was wrong for hours in the middle of a recording was said to agree | Every 10 minutes count |
| Lines that the import left out were not mentioned in the report of the command line | The report takes the remarks from `import.json` |
| Two gyros that disagreed at the time of the event were given as one heading | Every value that differs is given |
| A new alarm text or a higher priority was not listed, and later alarms appeared in the minutes around an event | Both corrected |
| Packet numbers were cut off on paper | They are printed in full |
| The README did not name a missed attacker and the false marks | It does |

## The control network

| Finding | Now |
|---|---|
| After a jump of the packet numbers all later messages of a connection were dropped as repeats, and the page said that no command was seen | Only bytes that were read before are a repeat |
| A second packet with the same number and other content was dropped. It could be the command that the device took | Both are read, and the page says so |
| Two packets that changed places could hide an S7 stop or turn the order of two commands around | The order of the connection counts |
| Some S7 messages were ignored, such as a password, a transfer to a numerical control, and jobs of the test tool | They are commands. Answers without a question and blocks without a beginning are counted |
| “Refused” was said when the device was still working, or when one of two values was accepted | The page says that the result is open |
| Data that could not be read shortly before a change was not mentioned beside that change | It is |
| A clock that went back, and packets that the recording computer missed by its own count, were not mentioned | Both are named |
| Another program block or timer counted as usual | It is marked |
| A device on the list of the ship was called unlisted when it gave a command | The page says that it is listed as a device |

In 75 synthetic captures with random division, repeats, wrong order and losses, no difference to the true commands was left without a remark. Before the change 24 of 60 had one.

## Speed and safety

The audit found no way to run code through a recording and no request to the internet. Twenty devices in one hour of recording took more than a minute, because the file was read again for every pair. It is read once now, and the results are equal. A capture with 3,000 connections that all miss a packet took four minutes and takes six seconds now. The page has a Stop button, saved reports forbid scripts and requests, and [SECURITY.md](../SECURITY.md) says how to report a weakness.

## Not corrected

- The scripts for the comparison of 551,790 Modbus commands are [not in this repository](NETWORK.md#how-it-was-checked).
- The core does not use RMC of receivers that give no navigation status. See [the report](REPORT.md#interruptions).
- A gyro that stays on one value while the rudder moves gets no remark.
- Recorder ports with more than four digits could share one label. No such export is known.
- A flood of more than a million new connections in a capture can need several gigabytes of memory.
- The published sets of the network report were not read again. See [what was checked](NETWORK.md#how-it-was-checked).
- No real capture of the engineering software of Siemens was available. Its usual watching of values may appear as a job of the test tool.
- Safari, Firefox and screen readers were not tested.
