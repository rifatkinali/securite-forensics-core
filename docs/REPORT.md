# One-page report

[Overview](../README.md) · [Prepare a recording](IMPORT.md) · [Repeated headings](RELAY.md) · [Limitations](LIMITATIONS.md)

After an accident or a failure the first question is often simple. What is in the recording, and what is missing? This report answers it on one page that can be printed.

## In the browser

Download [index.html](index.html) with *Download raw file* on GitHub, open it in a browser and drop the files on it. Nothing has to be installed. The page is one file that holds the core and the tools, and it also works without the internet. Its security policy forbids every network request, so the recording stays on the computer.

- It reads PCAP and PCAPNG captures, the three logger formats of the [import](IMPORT.md) and prepared logs. Other files are refused with a reason.
- It reads one export of a voyage data recorder, the [FURUNO layout](IMPORT.md#voyage-data-recorders) with one file per stream. Choose or drop the whole folder. This was checked with synthetic files only.
- For logger files it asks which device is in which file, and for the clock of the logger if the file does not state it.
- Long captures and logger files are divided into parts with one report each. Up to 512 MB can be chosen at once.
- The digests and the places in the report belong to the files you chose, not to a prepared copy.
- Several network interfaces are reported separately. One button compares them together.

## On the command line

[report.mjs](../tools/report.mjs) writes the same report to a file.

~~~sh
node tools/report.mjs --out=../case-01/report.html ../case-01/2024-02-11T0000.log
~~~

Give it one log or the captures of one session. [Prepare](IMPORT.md) other formats first. For the export of a voyage data recorder see [which one can be read](IMPORT.md#voyage-data-recorders). The report contains names and times from the recording, so it must be written outside the repository. An existing file is never replaced. `--json` prints all results instead of the page.

![A report on a synthetic recording of 20 minutes](figures/report.png)

*A synthetic recording. One GPS stops for 46 s and the other drifts away by 360 m. The second gyro runs off by 4 degrees. The ECDIS only repeats the first gyro. Run `node examples/report.mjs --html` to print this page.*

## How to read it

| Part | Meaning |
|---|---|
| At a glance | The results below in a few sentences |
| What was recorded | Every series of positions (GGA, RMC) and headings (HDT, THS). White parts of the strip have no usable message |
| Interruptions | More than 10 s without a usable message, also at the start and the end. A slow sender is allowed five of the interval that 90% of its messages keep. A pause of the whole recording is listed once |
| Where the senders differ | One comparison for every two senders. A sender is a talker code on one recorded path. If a sender has two message types, the type that both share is used. Each strip has its own scale |
| Repeat of the other? | For headings the [relay search](RELAY.md), for positions the repeat search of the [core](METHODS.md#6-assess-independence--si1) |
| The clock of the recorder | Recorder time minus the UTC inside the position messages, for every sender. See [below](#the-clock) |
| Set aside | Unusable messages with their reason and the first place, and other message types with their count |

The report sets no alarm. It shows the largest difference and where it is, not whether it matters.

## The clock

Every position message carries the UTC of its fix. The report compares it with the time that the recorder gave to the same message. [clock.mjs](../tools/clock.mjs) holds the rules. They were fixed before this check ran on ship recordings.

- **Difference.** A difference of more than 2 s is reported, whether it is typical for the recording or holds only at its start or end. A receiver needs time to send, often up to a second, so a small plus is normal. A clear minus is not, because a message cannot arrive before its fix. Then the recorder is behind, or the time in the message is wrong.
- **Changing difference.** If the difference changes by more than 1 s during the recording, the report gives the range and not one number. Senders disagree only if they differ from each other by more than 2 s at the same time, compared in parts of 10 minutes.
- **Sudden change.** The median of the minute before is compared with the minute after. A step of more than 1 s is listed with its place. For a recorder that notes whole seconds the limit is 1.9 s. If all senders show the step at the same time, the recorder was probably set. If only one does, that sender or its connection changed.
- **Time zone.** A difference close to whole or half hours suggests that the chosen time zone is wrong.
- **Old receivers.** A date that is 1,024 weeks off is a known counter overflow. It is named and left out of the difference.
- **Limits.** The check needs 30 usable positions of one sender. GGA has no date, so an error of whole days stays hidden without RMC. The report does not correct any time.

## What to keep in mind

- **Work on a copy and keep the original.** The report prints the digest of the file that was read. If you imported the recording first, that is the prepared file. The import index leads back to the original.
- **Names are not proof.** “Gyro” or “ECDIS” comes from the two letters at the start of the message. A device can be set to send others.
- **Differences include time.** Messages up to 500 ms apart are compared by their arrival. A ship at 10 knots moves about 5 m in a second, so a receiver that sends late appears behind.
- **An interruption has many causes.** The device, the cable, the recorder or a lost satellite fix can stop usable messages.
- A report covers one session within the limits of the core. On the command line write one report for each prepared part of a longer recording.

## How it was checked

A separate Python program calculated the counts, interruptions, differences and their places again from the text of 50 prepared logs of the [field checks](FIELD_CHECKS.md) and of the merchant ship log. All were equal. The clock check was run on 253 prepared logs with positions from five research vessels. A separate Python program gave the same differences and changes for all 506 series. In three of them it counted one damaged message more, which the core had excluded. On four vessels the typical difference stayed between −0.01 and +1.7 s and no change was found. On the fifth, TN420, the logger clock fell up to 3 s behind and was set forward five times by 2.2 to 3.3 s. Both receivers showed every step at the same moment. The rule for a changing difference was added after this run. The repeat gave the same values and changes. It now reports six more logs of TN420, in which the clock was more than 2 s behind for a part of the time. The [field checks](FIELD_CHECKS.md#clock-offsets-on-the-ships) had found the drift before. The same logs can appear in several comparisons, so these are not 253 independent recordings.

The repeat results have their own [check](RELAY.md#how-it-was-checked). [A synthetic test](../tools/test-report.mjs) covers late starts, early ends, slow senders, unusable messages, packets and refusals. The report has not been used on the recording of a real accident.

The program inside the page gave the same results as the command line tools for raw logs of three research vessels, the merchant ship log and four published network captures. Every place it printed led to the right bytes of the original file. In the saved data the last digit of a distance can differ between a browser and Node.js, because they round sines and cosines differently. In one of the five a distance of 6.3 m differed in the fifteenth decimal place, and the report was the same. Five of these recordings were also opened with the page itself in Chromium, without a network connection. The page made no request. Firefox and Safari were not tried. [A test](../web/test.mjs) repeats the comparison on synthetic files and checks that `index.html` is built from the present sources. After a change run `node web/build.mjs > docs/index.html`.
