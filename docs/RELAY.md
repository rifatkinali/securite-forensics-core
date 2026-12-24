# Repeated headings

[Overview](../README.md) · [Methods](METHODS.md) · [Limitations](LIMITATIONS.md) · [Field checks](FIELD_CHECKS.md)

An INS or ECDIS often sends the heading of the gyro again. Its agreement with the gyro is then no second confirmation. The core searches for such repeats, but only between sentences of the same type. A gyro that sends HDT and an INS that repeats it as THS are not compared. [relay.mjs](../tools/relay.mjs) compares the values instead of the text. It uses the heading sentences that the core accepts and does not change the core.

~~~sh
node tools/relay.mjs ../case-01/2024-02-11T0000.log
~~~

Give it one log or the captures of one session, as for `analyzeSession`. It tests every pair of heading series in both directions. `--json` prints the limits, counts, file digests, series and line references.

## The rule

1. The follower may not have more decimals than the source. Trailing zeros do not count, so `113.60` has one decimal if every value of the series ends in zero. A finer source is rounded to the follower.
2. Only value changes of the follower count. Each is compared with the last two source values, not older than 2 s, at lags from -1 to 5 s in steps of 50 ms. The best lag is kept. If several lags fit equally well, the one closest to zero is printed, so it is not the delay of the device.
3. The same test is run with source values that are 10 to 60 s older. This shows how often a match happens on this course by itself.

| Reading | Rule |
|---|---|
| Repeats the source | At least 20 changes, at least 95% match, and less than 50% match older values |
| No repeat found | Less than 95% match |
| Too few changes | Fewer than 20 changes could be compared |
| Too steady | At least 95% match, but so do half of the older values |
| Finer than the source | The follower has more decimals, so it is not tested in this direction |

The first two limits are those of the core. All limits were fixed before the first run on ship recordings and were not changed afterwards.

## What it cannot tell

- **A repeat is not proof of one sensor.** Separate instruments that print one decimal can agree by chance for minutes. The tool prints a warning for records shorter than two hours with such values.
- **It does not show the direction.** Often both directions fit. The order of arrival depends on cables and devices as well.
- **No repeat found is not independence.** Smoothing, an added correction, a delay above 5 s or a source that was not recorded hides a shared gyro.
- It covers headings only.

## How it was checked

Four pairs of separate instruments from the [field checks](FIELD_CHECKS.md) were tested in 147 sessions of up to 12 hours, and again in parts of 275 s, the length of the merchant ship log. A separate Python program repeated all 34,620 tests and got the same readings, lags and counts.

**Separate instruments.** Every repeat found here is a false one. The coarse variant rounds both instruments to 0.1°, as many gyros print. Each pair is tested in both directions.

| Pair | Sessions, as recorded | Sessions, coarse | Parts, as recorded | Parts, coarse |
|---|---|---|---|---|
| TN420, two gyros | 0 of 40 | 0 of 40 | 0 of 5,816 | 1 of 5,816 |
| RR2401, gyro and Seapath | 0 of 70 | 0 of 70 | 0 of 1,838 | 31 of 1,838 |
| SR2410, Hemisphere and Seapath | 0 of 74 | 0 of 74 | 0 of 2,932 | 0 of 2,932 |
| SR2410, two Seapaths | 0 of 110 | 0 of 110 | 1 of 2,968 | 559 of 2,968 |

- **Whole sessions gave no false repeat.** The highest share was 92%, between the two Seapaths in the coarse variant. That is close to the limit of 95%.
- **Short parts with one decimal are weak evidence.** For the two Seapaths 19% of the parts gave a false repeat.

**Copies.** The left instrument was compared with its own values, rounded to 0.1° and sent again 300 to 400 ms later by the script. The search found 146 of 147 sessions and 6,453 of 6,777 parts. The others had too few changes or too steady a course. No copy was read as "no repeat found". Real devices may smooth or correct a heading, which this copy does not.

**Merchant ship.** In the 275 s of the [bulk carrier](FIELD_CHECKS.md#a-merchant-ship) all 211 changes of the INS heading and all 210 of the ECDIS heading match the gyro. Older values match 6%. The record is short and coarse, so the warning above applies. A look at the data after the run gives some support: among 7,354 coarse parts of separate instruments with at least 200 changes, one matched completely.

[A synthetic test](../tools/test-relay.mjs) covers both sentence types, rounding, north, early arrival, separate instruments and undecided cases. To run the ship check again, follow the [field checks](FIELD_CHECKS.md#run-it-again) and then run `python3 -B relay.py ../../field-work`. The [result file](../validation/relay-results.json) holds totals only.
