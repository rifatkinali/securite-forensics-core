# One-page report

[Overview](../README.md) · [Prepare a recording](IMPORT.md) · [Repeated headings](RELAY.md) · [Limitations](LIMITATIONS.md)

After an accident or a failure the first question is often simple. What is in the recording, and what is missing? This report answers it on one page that can be printed.

## In the browser

Download [index.html](index.html) with *Download raw file* on GitHub, open it in a browser and drop the files on it. Nothing has to be installed. The page is one file that holds the core and the tools, and it also works without the internet. Its security policy forbids every network request, so the recording stays on the computer.

- It reads PCAP and PCAPNG captures, the five logger formats of the [import](IMPORT.md) and prepared logs. Other files are refused with a reason.
- It reads two exports of voyage data recorders [from FURUNO](IMPORT.md#voyage-data-recorders) and [some files of JRC and Danelec](IMPORT.md#jrc-and-danelec). Choose or drop the whole folder. This was checked with synthetic files only. For some other recorders it says [what to ask for](IMPORT.md#other-recorders).
- For logger files it asks which device is in which file, and for the clock of the logger if the file does not state it.
- Long captures and logger files are divided into parts with one report each. Up to 512 MB can be chosen at once.
- The digests and the places in the report belong to the files you chose, not to a prepared copy.
- A capture that holds control messages gets a [report on commands](NETWORK.md) as its last part. Choose the log of the bridge together with the capture to see both on [one time line](NETWORK.md#one-time-line).
- Several network interfaces are reported separately. One button compares them together.

## On the command line

[report.mjs](../tools/report.mjs) writes the same report to a file.

~~~sh
node tools/report.mjs --out=../case-01/report.html ../case-01/2024-02-11T0000.log
~~~

Give it one log or the captures of one session. [Prepare](IMPORT.md) other formats first. For the export of a voyage data recorder see [which ones can be read](IMPORT.md#voyage-data-recorders). The report contains names and times from the recording, so it must be written outside the repository. An existing file is never replaced. `--json` prints all results instead of the page.

Add the time of an event to see the minutes around it. The time is recorder time, in UTC with `Z` or with the offset of the ship. In the browser there is a field for it above the report.

~~~sh
node tools/report.mjs --out=../case-01/event.html --at=2024-02-11T03:25:00+03:00 ../case-01/2024-02-11T0000.log
~~~

![A report on a synthetic recording of 20 minutes](figures/report.png)

*A synthetic recording. One GPS stops for 46 s and the other drifts away by 360 m. The second gyro runs off by 4 degrees. The ECDIS only repeats the first gyro. Run `node examples/report.mjs --html` to print this page.*

## How to read it

| Part | Meaning |
|---|---|
| At a glance | The results below in a few sentences |
| What was recorded | Every series of positions (GGA, RMC) and headings (HDT, THS). White parts of the strip have no usable message |
| Interruptions | More than 10 s without a usable position or heading, or without a valid value of the rudder, steering mode, engine or thrusters. Also at the start and the end. See [below](#interruptions) |
| Where the senders differ | One comparison for every two senders. A sender is a talker code on one recorded path. If a sender has two message types, the type that both share is used. Each strip has its own scale |
| What changed | Changes of rudder, steering, engine, thrusters, alarms, heading and speed. See [below](#what-changed) |
| Repeat of the other? | For headings the [relay search](RELAY.md), for positions the repeat search of the [core](METHODS.md#6-assess-independence--si1) |
| The clock of the recorder | Recorder time minus the UTC inside the position messages, for every sender. See [below](#the-clock) |
| Set aside | Unusable messages with their reason and the first place, and other message types with their count |

The report sets no alarm. It shows the largest difference and where it is, not whether it matters.

## Interruptions

- **Limit.** The limit is 10 s. A slow sender is allowed five of the interval that 90% of its messages keep, or of the middle interval if there are fewer than 20. Messages without a usable value count for this interval. A GPS that loses its fix again and again but still sends every second is therefore held to 10 s, and every longer loss is listed. Messages without a fix are also counted under “Not usable”. The page prints each limit of a position or heading above 10 s.
- **Senders without any usable value.** A device can send all the time and never give a position, a heading or a rudder angle. It is named with the number of its messages and the reason of the first one, and then the page does not say that nothing was interrupted.
- **Receivers of the newer standard.** The core reads RMC with 13 fields only if the last field, the navigation status, is S for safe. Many receivers always send V there, which means that they give no such status. Their RMC is not used and the page says so. Their GGA is.
- **Pauses that are not listed.** If a sender is often silent and sends nothing meanwhile, a burst of a slow sender and a lost signal look the same. The page then gives the number, the longest and the sum of these pauses and says that it cannot tell.
- **Rudder, steering, engine and thrusters.** They are judged only if their messages come regularly, with a limit of 10 s or five of the middle interval. They have their own sentence and stand below the positions and headings in the table, so that thrusters switched off at sea do not hide a lost position. The page names the others. Telegraph, alarms and alerts are often sent only when something changes, so they are never judged. The table of quantities gives the time of the first and last message of all.
- **Whole recording.** A pause of all senders is listed once.

## What changed

![The minutes around a synthetic grounding](figures/timeline.png)

*A synthetic grounding at 03:25:00. Run `node examples/report.mjs --accident` to print this page.*

With `--at` the page starts with two tables. The first gives what every sender last said before the moment, with the age of that message. The second lists every change that touches the time from 10 minutes before to 5 minutes after, together with interruptions and steps of the recorder clock. A change or interruption that began before these minutes and ended after them is listed with a remark. The list gives the order in time. It does not say that one thing caused the other.

| Quantity | Messages | Listed as a change |
|---|---|---|
| Rudder and rudder order | RSA, ROR, HTD | 5° or more |
| Heading | HDT, THS | 10° or more |
| Course set on the autopilot | HTD | 5° or more |
| Speed over ground | RMC | 2 knots or more, on medians of 10 s |
| Shaft and engine speed | RPM | 10% of the largest value that three messages in a row reached, at least 5 rpm |
| Pitch, engine lever, thrusters | RPM, PRC, TRC, TRD | 10% or 10° (thruster speed in rpm as for shafts) |
| Steering mode, override, limits, telegraph | HTD, ETL | Every change, and the first message if it comes more than 10 s after the start and is not the usual rhythm of the sender |
| Direction of a thruster, heading reference | Field 6 of TRC and TRD, field 13 of HTD | 10 or more, every change. Shown as recorded, see below |
| Alarms and alerts | ALR, ALF | Every change of state, the first message of an active one, and another text or priority of an active one. Numbers in the text do not count |

[events.mjs](../tools/events.mjs) holds the rules.

- **Beginning and end.** A change begins where the value leaves what was usual in the minute before (5 minutes for speed). It ends where the new value stays or turns back. The two messages named in the list are near these points, so their difference can be a little below the limit. A slow drift has no clear beginning, so its time is only rough. A turn slower than about 8° a minute is listed in steps of 10°.
- **Side of a turn.** A change of heading has its total angle and its side, so a turn of 270° does not look like one of 90° to the other side. If two headings lie more than 90° or 10 s apart, the side is not known, and the page says so.
- **First message.** Some telegraphs send a message only when the lever moves. The first order of such a recording is listed as “first seen”. The first value of a measured quantity is not a change. The table of quantities shows its time.
- **Reaction to an order.** The report gives the time from a rudder order to the first movement of more than 1° in that direction, and from a telegraph order to the same answer. If the rudder still moves the other way, the time runs to 1° after the point where it turns back. A rudder that stands 5° or more beyond the ordered angle has to come back towards it. All times are those of the recorder. Messages sent once a second make them uncertain by about a second. After a longer pause the page gives the time before and after it.
- **“Did not follow within 30 s”** needs messages of the rudder or of the answer during all of these 30 s, without a pause of more than 10 s (15 s for the telegraph). Otherwise the page says that it is not known, and why. The recording can end, the messages can stop, or there are none.
- **Replaced orders.** If a new order comes before the reaction, the first one is not judged. A lever that is moved through several positions gives several orders, and only the last one counts. If the messages up to the new order show no reaction, the page says that as well, because a rudder that is stuck can hide behind an order every few seconds.
- **Two rudders.** The first field of RSA and ROR is the starboard or the only rudder, the third field the port one. If ROR gives an order for the port rudder too, each order is compared with its own rudder. HTD and a single order of ROR do not name a rudder, so they are compared with every one. If several senders report the same rudder, the page names them and gives the result of each.
- **“Did not follow” is not a failure of the steering gear.** The sensor, its cable or the recorder can cause it as well.
- **Rudder angle.** The standard does not promise that a rudder sensor is exact to the degree.
- **Fields that were not checked.** Field 6 of TRC and TRD is probably the direction of the thrust, and field 13 of HTD the heading reference of the autopilot, T for true and M for magnetic. The standard was not at hand to check either. The page shows both as recorded and marks a course that was given on two references.
- **Alert letters.** Manuals give the state letters of ALF different meanings. In a FURUNO manual A means acknowledged, in an Icom manual it means not acknowledged. The report uses the first reading and always prints the letter. Check the manual of the device.
- **Alarm times.** The time inside an alarm message is not used. On a ship recording it did not agree with the clock.
- **Not read.** Sound, radar pictures, AIS, tracked targets, doors, fire and water alarms. Control commands from a network capture have [their own report](NETWORK.md).

## The clock

Every position message carries the UTC of its fix. The report compares it with the time that the recorder gave to the same message. [clock.mjs](../tools/clock.mjs) holds the rules. They were fixed before this check ran on ship recordings.

- **Difference.** A difference of more than 2 s is reported, whether it is typical for the recording or holds only at its start or end. A receiver needs time to send, often up to a second, so a small plus is normal. A clear minus is not, because a message cannot arrive before its fix. Then the recorder is behind, or the time in the message is wrong.
- **Changing difference.** If the difference changes by more than 1 s during the recording, the report gives the range and not one number. It is taken from the start, the end and the middle value of every 10 minutes, so a slow excursion that comes back is seen as well. Senders disagree only if they differ from each other by more than 2 s at the same time, compared in parts of 10 minutes.
- **Sudden change.** The median of the minute before is compared with the minute after. A step of more than 1 s is listed with its place. For a recorder that notes whole seconds the limit is 1.9 s. If all senders show the step at the same time, the recorder was probably set. If only one does, that sender or its connection changed.
- **Time zone.** A difference close to whole or half hours, up to 14 hours, suggests that the chosen time zone is wrong.
- **Whole days.** A difference close to whole days suggests a wrong date. The page adds if both dates are equal once the day and the month are exchanged.
- **Old receivers.** A date that is 1,024 weeks off is a known counter overflow. It is named and left out of the difference.
- **Limits.** The check needs 30 usable positions of one sender. GGA has no date, so an error of whole days stays hidden without RMC. With RMC the days are taken from it, so the two do not count as a disagreement. The report does not correct any time.

## What to keep in mind

- **Work on a copy and keep the original.** The report prints the digest of the file that was read. If you imported the recording first, that is the prepared file. The import index leads back to the original. Keep the prepared log beside its `import.json`, because the report takes the remarks of the import from there.
- **Names are not proof.** “Gyro” or “ECDIS” comes from the two letters at the start of the message. A device can be set to send others.
- **Differences include time.** Messages up to 500 ms apart are compared by their arrival. A ship at 10 knots moves about 5 m in a second, so a receiver that sends late appears behind.
- **Line numbers.** The core ends a line at a carriage return, also without a line feed. If a text log holds such returns, the page gives their number, because other programs can count fewer lines.
- **An interruption has many causes.** The device, the cable, the recorder or a lost satellite fix can stop usable messages. The table gives the number of messages that came meanwhile without a usable value. If there are some, the device was still sending, for example without a fix or with a heading that it marks as estimated.
- A report covers one session within the limits of the core. On the command line write one report for each prepared part of a longer recording.

## How it was checked

A separate Python program calculated the counts, interruptions, differences and their places again from the text of 50 prepared logs of the [field checks](FIELD_CHECKS.md) and of the merchant ship log. All were equal. The clock check was run on 253 prepared logs with positions from five research vessels. A separate Python program gave the same differences and changes for all 506 series. In three of them it counted one damaged message more, which the core had excluded. On four vessels the typical difference stayed between −0.01 and +1.7 s and no change was found. On the fifth, TN420, the logger clock fell up to 3 s behind and was set forward five times by 2.2 to 3.3 s. Both receivers showed every step at the same moment. The rule for a changing difference was added after this run. The repeat gave the same values and changes. It now reports six more logs of TN420, in which the clock was more than 2 s behind for a part of the time. The [field checks](FIELD_CHECKS.md#clock-offsets-on-the-ships) had found the drift before. The same logs can appear in several comparisons, so these are not 253 independent recordings.

The list of changes was compared with known events in synthetic recordings. No open recording of a ship with rudder and engine messages was found, so these were checked with synthetic data only. Alarms were read from a short log of a merchant ship and from [two more recordings](FIELD_CHECKS.md#a-voyage-data-recorder-and-a-collision), where they never changed. Heading and speed were checked on ship recordings. The rules were adjusted on 53 prepared logs from research vessels, and one small correction followed after 100 more. They then ran unchanged on 59 logs that had not been used. A separate Python program found all 527 changes of these logs at the named messages. It also searched 29,091 intervals of three minutes for a change of more than 1.5 times the limit and found none that was missing. Two gyros on one ship gave 126 and 127 changes. This shows that the list follows the messages. It does not show that the limits are the best ones for an accident.

The rules for interruptions, orders, turns and whole days were changed after these checks, because an audit with synthetic recordings found wrong or missing statements. The new rules were tested on synthetic recordings only. The runs on ship recordings were not repeated with them. A second audit in December 2026 led to more changes, listed in [REVIEW.md](REVIEW.md).

The repeat results have their own [check](RELAY.md#how-it-was-checked). [A synthetic test](../tools/test-report.mjs) covers late starts, early ends, slow senders, unusable messages, packets and refusals.

The report was used on [one recording of a real accident](FIELD_CHECKS.md#a-voyage-data-recorder-and-a-collision), a collision, and on 12 hours of a voyage data recorder. Both hold headings and positions, but no rudder and no engine. This shows that such recordings can be read. It does not show that the report helps to find a cause.

The program inside the page gave the same results as the command line tools for raw logs of three research vessels, the merchant ship log, the 12 hours of a voyage data recorder and four published network captures. Every place it printed led to the right bytes of the original file. In the saved data the last digit of a distance can differ between a browser and Node.js, because they round sines and cosines differently. In one of the five a distance of 6.3 m differed in the fifteenth decimal place, and the report was the same. Five of these recordings were also opened with the page itself in Chromium, without a network connection. The page made no request. Firefox and Safari were not tried. [A test](../web/test.mjs) repeats the comparison on synthetic files and checks that `index.html` is built from the present sources. After a change run `node web/build.mjs > docs/index.html`.
