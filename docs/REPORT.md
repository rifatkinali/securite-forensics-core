# One-page report

[Overview](../README.md) · [Prepare a recording](IMPORT.md) · [Repeated headings](RELAY.md) · [Limitations](LIMITATIONS.md)

After an accident or a failure the first question is often simple. What is in the recording, and what is missing? [report.mjs](../tools/report.mjs) answers it on one page that opens in any browser and can be printed.

~~~sh
node tools/report.mjs --out=../case-01/report.html ../case-01/2024-02-11T0000.log
~~~

Give it one log or the captures of one session. [Prepare](IMPORT.md) other formats first. It cannot open the files of a voyage data recorder. Export those with the software of the manufacturer. The report contains names and times from the recording, so it must be written outside the repository. An existing file is never replaced. `--json` prints all results instead of the page.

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

- **Work on a copy and keep the original.** The page prints the digest of the file that was read. If you imported the recording first, that is the prepared file. The import index leads back to the original.
- **Names are not proof.** “Gyro” or “ECDIS” comes from the two letters at the start of the message. A device can be set to send others.
- **Differences include time.** Messages up to 500 ms apart are compared by their arrival. A ship at 10 knots moves about 5 m in a second, so a receiver that sends late appears behind.
- **An interruption has many causes.** The device, the cable, the recorder or a lost satellite fix can stop usable messages.
- The page covers one session within the limits of the core. For a longer recording write one report for each prepared part.

## How it was checked

A separate Python program calculated the counts, interruptions, differences and their places again from the text of 50 prepared logs of the [field checks](FIELD_CHECKS.md) and of the merchant ship log. All were equal. The repeat results have their own [check](RELAY.md#how-it-was-checked). [A synthetic test](../tools/test-report.mjs) covers late starts, early ends, slow senders, unusable messages, packets and refusals. The report has not been used on the recording of a real accident.
