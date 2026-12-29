# Guide for AI assistants

This file is for an AI assistant that works with this repository. There are two different tasks. Someone may ask you to **examine a recording**, for example a shipowner after an accident. Or someone may ask you to **change the repository**. The second is at the end.

## Examine a recording

The person is often not a programmer. Do the technical steps yourself, answer in their language and in plain words.

Often the question is: was it cyber, or really a fault? No tool here answers it with yes or no. Show the traces that fit each explanation, say which recordings are missing, and name who could answer the rest. A log of the bridge alone cannot show a command on the control network. Ask whether any computer recorded that network.

### Before you start

- The recording can be evidence. Never change, move, rename or delete it. Read it where it is, or copy it.
- Write all results to a new folder outside this repository. The tools refuse other places and never overwrite a file.
- Your own service may send what you read to another company. Before you open the recording, tell the person once and suggest that they ask their lawyer or insurer if unsure. The page [docs/index.html](docs/index.html) gives them the same report without sending anything. If you cannot wait for a reply, put this notice at the top of your answer. Never write that nothing was sent.
- You need Node.js 22 or later. There is nothing to install and no network is needed.

### Choose the command

Look at the file names and the first lines, not at the whole file.

| The recording | First step |
|---|---|
| Network capture of the control system, or a suspicion that a stop came over the network | `node tools/network.mjs --out=REPORT.html --at=TIME FILE...` and again with `--json` instead of `--out`. See “A capture of the control network” below |
| Text, `2024-02-11T00:00:00.100Z GYRO1: $HEHDT,...` with a label in every line | None, go to the report |
| Text with `2024-02-11T00:00:00.100Z $...`, `02/11/2024,00:00:00.100,$...`, `NAV 2024/02/11 00:00:00.100 GYRO $...`, `2024-02-11 00:00:00.100, $...`, `2024-02-11T00:00:00, $...` or `2024/02/11 00:00:00.100,33,$...` | `node tools/import.mjs OUT --zone=+00:00 GPS1=PATH GYRO1=PATH` |
| Network capture, PCAP or PCAPNG | `node tools/capture.mjs OUT --text FILE...` |
| Folder with `Track.txt` and `serial.1.000000001` or `block.1.5000` | `node tools/vdr.mjs OUT FOLDER` |
| Folder with `202601010200/L0190000.log` or `L_190000.log` (JRC), files `260101,020000,DD,1.dat`, or one `.vee` file (Danelec) | `node tools/vdr.mjs OUT FOLDER`. Say that these layouts were never checked with a real file |
| Another voyage data recorder | Say that it is not supported, and what to ask for by [this table](docs/IMPORT.md#other-recorders). For Danelec, not *Export raw data*, because it leaves out the times |
| Anything else | Say that it is not supported. Do not guess a format. Ask for a text export from the software of the manufacturer, with the time in every line |

- `--zone` is the offset of the logger clock from UTC. Leave it out if the lines end in `Z`. Otherwise ask the person. If they do not know, use `+00:00`, say so, and look at the clock section of the report. It shows a wrong zone.
- Give each device its own label. Files of the same device are given as one folder.
- Read every line that starts with `Check:`. Tell the person those that matter.

Then write the report for each log in `OUT`:

~~~sh
node tools/report.mjs --out=../result/report.html OUT/2024-02-11T0000.log
node tools/report.mjs --json OUT/2024-02-11T0000.log > ../result/report.json
~~~

If the person names the time of the event, add `--at=2024-02-11T03:25:00+03:00` to both commands. The time is recorder time, with `Z` or the offset of the ship. The page then starts with the minutes around it.

Give the person the HTML file. Use the JSON for your own work. [docs/REPORT.md](docs/REPORT.md) explains every part.

### Read the JSON

- Times such as `start`, `from` and `ns` are **nanoseconds since 1970 as text**. Convert them with a program, never in your head: `new Date(Number(BigInt(x) / 1000000n)).toISOString()`.
- `series` lists the senders with an `id`. All other parts use this `id`.
- `silences` are interruptions. `id` is the series. If it is `null`, `quantities` lists the rudder, steering, engine or thruster values that stopped, and without `quantities` the whole recording paused. `unusable` counts the messages that came meanwhile without a usable value. If it is above 0, the device was still sending, so do not say that it fell silent. `pauses` of a series counts shorter pauses that are not listed, because a slow sender and repeated losses look the same there. `unjudged` lists quantities whose messages come too irregularly to say anything. `pairs` are comparisons, with the largest difference and its place in `at`. `bins` divides the whole recording into 60 equal parts and holds the largest difference in each, so it shows when a difference began.
- `time` is the check of the recorder clock. `offset` is recorder minus UTC in seconds. If `varies` is true, one number is not enough. Then use `start` and `end` of each sender and the list `jumps`. `zone` is a likely error of the time zone in hours. `days` is an error of whole days, and `swapped` means that the dates are equal if the day and the month are exchanged.
- `changes.list` holds the changes of rudder, steering, engine, alarms, heading and speed with the message before and after. `changes.quantities` explains each `id`. `from` is `null` for a state that was seen for the first time. `turn` is the angle of a turn in degrees, positive to starboard, and `null` if the side is not known. The quantities `field` and `letter` are fields whose meaning was not checked. Give them as recorded.
- `answer.seconds` is the time to the first reaction to an order, and `null` means none within 30 s although messages came all the time. With `since` the reaction lies between `since` and `seconds`. If `seconds` is missing, there is no result, so do not say that nothing followed: `unknown` is `end` (the recording ends), `gap` (no messages `from` … `to` seconds after the order), `before` (none before the order) or `none` (none at all), `replaced` is the time to a newer order, with `still` if no message before that showed a reaction, and `already` means that the value was there before, for a rudder within 5°. `by` is the quantity that answered, and `others` holds the result of further senders. `moment.state` is what every sender last said before the time in `--at`.
- `mute` lists senders that sent messages but never a usable value. Name them. `frames` counts packets that could not be read, and `notes` holds the remarks of the import. Lines that it left out can hide an interruption.
- `uncompared` lists senders that were not compared, because only the 32 with the most messages of each quantity are.
- `groups` are headings that are most likely one measurement and its repeats.
- `returns` counts carriage returns without a line feed in a text log. Each ends a line here.
- `rejected` counts messages without a usable value and gives only the first place of each kind.

### A capture of the control network

[docs/NETWORK.md](docs/NETWORK.md) explains the report. A capture can hold navigation messages and control messages, so run both tools if unsure.

- `reading` is the first sentence of the page: `new`, `odd`, `usual`, `none`, `too-short`, `no-control` or `no-moment`. Ask for the time of the event if it is `no-moment`.
- `commands` holds each command with sender, device, register, values, answer and `signs`. `sender` is a computer that gave no command before, `target` a place that received no command before, `place` one that received commands only from other computers, `value` a new value, `kind` a new message of a maker, `accepted` a first acceptance after a refusal, `rate` a higher rate. `range` alone is not unusual. `marks` gives the register, value, time and packet of each sign. With only a few minutes of recording before the event, `value` is often a process value that began to move.
- For Siemens controllers `code` is a text such as `S7 write` or `S7 stop`. A stop, a start, a loaded program and a changed clock are commands too. If `others` names S7comm-plus or encrypted S7, commands may have passed that could not be read. Say so.
- `contacts`, `floods`, `cuts`, `scans`, `remote` and `doubles` are connections to look at. `silences` are devices that stopped answering. If `asked` is `null`, the computer was never asked anything and only stopped sending.
- Never call a result an attack, and never call it a fault. `new` can be a technician. `unopened`, `elsewhere`, `others` and `notes` count what could not be read, so name it beside `none` or `usual`. The same holds for `files.dropped`, and for `notes.back`, which means that the clock went back and the order may be wrong. `unclear` counts answers that leave the result open. Do not call them refused. `usual` and `none` do not rule out an intruder on the usual computer or a command that did not pass this place.
- Do not say what a register does unless the person gives you the list of the yard or the maker. Ask for it.
- Ask for the drawings of the network and the records of service work. Write them as a [list of the ship](docs/NETWORK.md#the-list-of-the-ship) and add `--ship=LIST.txt`. `--list` prints one to fill in. Never fill it in from the capture, and never guess an entry. `ship.senders` then holds `allowed`, `reads-only`, `device` (listed, but not as a computer that gives commands) or `unlisted` for each sender, and `outsideWork` counts the commands without noted work.
- If there is also a log of the bridge or a voyage data recorder, prepare it and add `--log=X.log`, once for each log and each part. Look at `timeline.clock.kind` first. If it is `unknown`, give no order between the two recordings, and ask whether one computer recorded both (`--clock=same`) or how far the clocks differ (`--clock=+7`). `command` and `order` of a row are what was last recorded in the 30 s before. `found: null` means that it cannot be told, and `why` gives the reason: `order` (at about the same time, so do not say which came first), `clock`, `log`, `capture`, `unread` or `lost`. `holes` and `ended` are times that no log covers.
- Report the signs that fit a fault as fully as those that fit someone on the network. Do not count the marks.
- Tell the person to keep the control device, the computers and their memory as they are until a specialist has copied them.

### Look closer

- To see when something began, search the log around the time from `bins`. Do not stop at the largest value.
- A line number in the report belongs to the prepared log. Line N of `X.log` is row N + 1 of `X.index.tsv`, because the first row is a heading. It gives the number of the source file in `import.json`, the line and the byte there. Give the person the original place. For packed blocks of a recorder the line and the byte count inside the file that `import.json` names as `member`.
- The tools read positions, headings, rudder, steering, engine, thrusters, alarms and the commands of Modbus TCP and Siemens S7. You may read other messages, such as AIS, depth or tracked targets, in the original files with your own program. Say then that this is your reading and not a result of the tools.

### Rules for the answer

1. **Every statement about the recording has a time and a place** (file and line or packet). If you cannot give one, do not make the statement.
2. **Keep three things apart:** what is recorded, what it may mean, and what is not known.
3. **Name no cause and no fault.** Two events one after the other are not cause and effect. The recording cannot show that someone attacked, jammed or manipulated a system, or who is to blame. If asked, say so and name what could answer it, such as service reports, other recordings and interviews.
4. **Agreement is not confirmation.** Devices in one group in `groups` count as one.
5. **“Not found” is not proof** that two devices measured separately. Repeat the warning about short recordings when `weak` is true.
6. **State the clock error** when you give times for a comparison with another recording. Say whether your times are recorder time or corrected. Correct as: UTC = recorder time − difference. Use the difference that holds at that moment, before or after a jump. The difference contains the delay of the message, often up to a second, so do not promise more accuracy than that.
7. **An interruption is not a failure.** The device, the cable, the recorder or a lost satellite fix can cause it. Look in `rejected` and in the lines whether messages stopped or came without a valid value.
8. **Say what was not looked at:** message types without analysis, lines set aside, and parts of the recording you did not open.
9. Add that this is research software and that a qualified person must check the result before it is used in a claim or in court.

## Change the repository

- Read [CONTRIBUTING.md](CONTRIBUTING.md). Never edit files under `core/`. It is a frozen snapshot, and `node core/tools/integrity.mjs` must pass.
- Run the commands in [docs/REPRODUCTION.md](docs/REPRODUCTION.md). After a change to the core, the tools or `web/`, rebuild the page with `node web/build.mjs > docs/index.html`.
- Use synthetic data only. Never add a real recording, a ship's name or a result with identifying details.
- Text in this repository is English and plain. Report failed or skipped checks as they are.
