# Synthetic validation material

| File | How it is produced | Coverage |
|---|---|---|
| example-mc1.txt | paired_log in tools/generate.py | UTC arrivals, a recording gap, wraparound headings, two RMC paths, invalid status and simulator flags |
| example-sm1.json | wiring version 1 | Synthetic device and multiplexer declarations |
| example-sm2.json | wiring version 2 | Additional receiver identities and shared declared paths |
| observer-fast.txt | steering_log | Synthetic HTD orders and RSA feedback with known timing |
| case-003.pcap | streams, packet and pcap | Offline generated Ethernet/IPv4/UDP frames containing synthetic NMEA and AIS records |
| browser-0.9.23.json | Frozen capture from the original 0.9.23-lab HTML in Chromium | Expected SHA-256 digests of MC1, SI1/2 and map coverage for the same seven selections and one delayed copy |
| browser.json | Frozen 0.9.22-lab browser regression capture | Expected SHA-256 digests for seven selections of MC1 and SI1, with or without a map |

Only the five synthetic inputs are generated. The two browser files are independent comparison baselines. The delayed copy is built in memory by delayedLog in support.mjs. All logs and packet records are fictional. The generation process constructs bytes in memory and transmits no traffic.

Keep fixture hashes fixed during a regression run. A changed line ending affects evidence offsets or digests even when parsed measurements appear identical.
