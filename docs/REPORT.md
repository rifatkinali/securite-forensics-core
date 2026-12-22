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
| Set aside | Unusable messages with their reason and the first place, and other message types with their count |

The report sets no alarm. It shows the largest difference and where it is, not whether it matters.

## What to keep in mind

- **Work on a copy and keep the original.** The report prints the digest of the file that was read. If you imported the recording first, that is the prepared file. The import index leads back to the original.
- **Names are not proof.** “Gyro” or “ECDIS” comes from the two letters at the start of the message. A device can be set to send others.
- **Differences include time.** Messages up to 500 ms apart are compared by their arrival. A ship at 10 knots moves about 5 m in a second, so a receiver that sends late appears behind.
- **An interruption has many causes.** The device, the cable, the recorder or a lost satellite fix can stop usable messages.
- A report covers one session within the limits of the core. On the command line write one report for each prepared part of a longer recording.

## How it was checked

A separate Python program calculated the counts, interruptions, differences and their places again from the text of 50 prepared logs of the [field checks](FIELD_CHECKS.md) and of the merchant ship log. All were equal. The repeat results have their own [check](RELAY.md#how-it-was-checked). [A synthetic test](../tools/test-report.mjs) covers late starts, early ends, slow senders, unusable messages, packets and refusals. The report has not been used on the recording of a real accident.

The program inside the page gave the same results as the command line tools for raw logs of three research vessels, the merchant ship log and four published network captures. Every place it printed led to the right bytes of the original file. In the saved data the last digit of a distance can differ between a browser and Node.js, because they round sines and cosines differently. In one of the five a distance of 6.3 m differed in the fifteenth decimal place, and the report was the same. Five of these recordings were also opened with the page itself in Chromium, without a network connection. The page made no request. Firefox and Safari were not tried. [A test](../web/test.mjs) repeats the comparison on synthetic files and checks that `index.html` is built from the present sources. After a change run `node web/build.mjs > docs/index.html`.
