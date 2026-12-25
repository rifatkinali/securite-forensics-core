"""Tell two GPS receivers apart that share one talker code, and check the import of the log that holds them.

Usage: python3 receivers.py original.log        (the log that merchant.py takes from the public sample; needs node)
The two positions of one fix time are turned into the directions of the ship with the gyro heading. The receiver on the
starboard side is then one device and the other the second. The antenna places in the log ($GPPOS) say what to expect.
Writes receivers-results.json with distances only.
"""
import hashlib
import json
import math
import re
import statistics
import subprocess
import sys
import tempfile
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
SHA256 = '2d30d56a3c9489965a32ad19d2e0d93a4add611ae4ef21ab9e3d2af99d0dedf3'
KEPT = re.compile(r'\$[A-Z]{2}(GGA|RMC|HDT|THS|RSA|ROR|HTD|ETL|RPM|PRC|TRC|TRD|ALR|ALF),')


def angle(value, side, digits):
    v = int(value[:digits]) + float(value[digits:]) / 60
    return -v if side in 'SW' else v


def imported(path, lines):
    with tempfile.TemporaryDirectory() as t:
        subprocess.run(['node', str(HERE.parent / 'tools/import.mjs'), f'{t}/out', '--zone=+00:00', f'SHIP={path}'], check=True, capture_output=True)
        got = [x for p in sorted(Path(t, 'out').glob('*.log')) for x in p.read_text('latin1').splitlines()]
    own = [f'{x[:10]}T{x[11:23]}Z SHIP: {x[25:]}' for x in lines if KEPT.match(x[25:])]
    if got != own:
        raise SystemExit('The import differs')
    return len(own)


def main():
    data = Path(sys.argv[1]).read_bytes()
    if hashlib.sha256(data).hexdigest() != SHA256:
        raise SystemExit('Another log')
    lines, fixes, gyro, places = data.decode('latin1').splitlines(), defaultdict(list), [], {}
    for x in lines:
        t, f = int(x[11:13]) * 3600 + int(x[14:16]) * 60 + float(x[17:23]), x[25:].split('*')[0].split(',')
        if f[0] == '$HEHDT':
            gyro.append((t, math.radians(float(f[1]))))
        elif f[0] == '$GPPOS':
            places[f[2]] = (float(f[4]), float(f[5]))
        elif f[0] == '$GPGGA':
            fixes[f[1]].append((t, angle(f[2], f[3], 2), angle(f[4], f[5], 3)))
    first = []
    for a, b in (v for v in fixes.values() if len(v) == 2):
        h = min(gyro, key=lambda g: abs(g[0] - a[0]))[1]
        north, east = (b[1] - a[1]) * 111320, (b[2] - a[2]) * 111320 * math.cos(math.radians(a[1]))
        across, along = east * math.cos(h) - north * math.sin(h), north * math.cos(h) + east * math.sin(h)
        first.append((across < 0, abs(across), along if across > 0 else -along))      # does the starboard one speak first?
    spread = lambda v: {'lowest': round(min(v), 2), 'median': round(statistics.median(v), 2), 'highest': round(max(v), 2)}
    (x1, y1), (x2, y2) = places['01'], places['02']
    result = {'logSha256': SHA256, 'linesImported': imported(sys.argv[1], lines), 'fixTimes': len(fixes), 'withTwoPositions': len(first),
              'expected': {'across': round(abs(x1 - x2), 1), 'along': round((y1 - y2) * (1 if x1 > x2 else -1), 1)},
              'acrossMetres': spread([x[1] for x in first]), 'alongMetres': spread([x[2] for x in first]),
              'starboardFirst': sum(x[0] for x in first), 'orderChanges': sum(a[0] != b[0] for a, b in zip(first, first[1:]))}
    (HERE / 'receivers-results.json').write_text(json.dumps(result, indent=1) + '\n')
    print(json.dumps(result, indent=1))


main()
