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

## Speed and safety

The audit found no way to run code through a recording and no request to the internet. Twenty devices in one hour of recording took more than a minute, because the file was read again for every pair. It is read once now, and the results are equal. The page has a Stop button, saved reports forbid scripts and requests, and [SECURITY.md](../SECURITY.md) says how to report a weakness.

## Not corrected

- The scripts for the comparison of 551,790 Modbus commands are [not in this repository](NETWORK.md#how-it-was-checked).
- The core does not use RMC of receivers that give no navigation status. See [the report](REPORT.md#interruptions).
- A gyro that stays on one value while the rudder moves gets no remark.
- Recorder ports with more than four digits could share one label. No such export is known.
- Safari, Firefox and screen readers were not tested.
