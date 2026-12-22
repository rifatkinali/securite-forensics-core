"""Compare the core's AIS position decoder with pyais on received ship traffic.

Usage: python3 ais.py AIS_REPOSITORY        (needs node and pyais 3.3.1)
Adds an "ais" section to results.json. Only totals are kept, no ship identities.
"""
import json
import re
import subprocess
import sys
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import pyais

HERE = Path(__file__).resolve().parent


def valid(sentence):
    m = re.fullmatch(r'[!$]([^*]*)\*([0-9A-Fa-f]{2})', sentence)
    total = 0
    for byte in (m[1] if m else '').encode('latin1'):
        total ^= byte
    return bool(m) and total == int(m[2], 16)


def reference(sentence):
    """Decode a single-sentence position report (types 1 to 3) with pyais."""
    f = sentence.split(',')
    if not re.fullmatch(r'!AIVD[MO]', f[0]) or f[1:3] != ['1', '1'] or f[5][:1] not in ('1', '2', '3'):
        return None
    try:
        m = pyais.decode(sentence)
    except pyais.exceptions.AISBaseException:
        return 'refused'
    if None in (m.lat, m.lon, m.speed, m.course, m.heading, m.second):
        return 'refused'                                 # the message ends early
    place = abs(m.lat) <= 90 and abs(m.lon) <= 180
    return (m.msg_type, str(m.mmsi).zfill(9), m.lat if place else None, m.lon if place else None,
            None if m.speed > 102.25 else m.speed, None if m.course >= 360 else m.course,
            None if m.heading >= 360 else m.heading, None if m.second >= 60 else m.second)


def equal(a, b):
    if a[0] != b[0] or a[1] != b[1]:
        return False
    limits = (2e-6, 2e-6, 0.051, 0.051, 0, 0)
    return all((x is None) == (y is None) and (x is None or abs(x - y) <= t) for x, y, t in zip(a[2:], b[2:], limits))


def compare(path):
    out = subprocess.run(['node', HERE / 'ais.mjs', path], check=True, capture_output=True).stdout
    core = json.loads(out)
    lines = [x.rstrip('\r') for x in path.read_text('latin1').split('\n') if x]
    n = Counter(lines=len(lines), coreValidSentences=core['scan']['accepted'])
    odd = Counter()
    for line, row in zip(lines, core['rows'], strict=True):
        sentence = line[line.find('!'):] if '!' in line else ''
        good = valid(sentence)
        n['checksumValid'] += good
        ref = reference(sentence) if good else None
        n['positionReports'] += ref is not None and ref != 'refused'
        if row is None and ref is None:
            continue
        if row is None:
            f = sentence.split(',')
            odd['incomplete for both decoders' if ref == 'refused' else f'core skipped, {len(f[5])} payload characters, MMSI {"0" if ref[1] == "0" * 9 else "set"}'] += 1
        elif ref is None or ref == 'refused':
            odd['core only'] += 1
        elif equal(ref, row):
            n['equal'] += 1
            n['withPosition'] += row[2] is not None
        else:
            odd['different value'] += 1
    return n, odd


if __name__ == '__main__':
    folder = Path(sys.argv[1]) / json.loads((HERE / 'sources.json').read_text())['ais']['path']
    logs = sorted(folder.glob('*.log'))
    total, odd = Counter(), Counter()
    with ProcessPoolExecutor(3) as pool:
        for n, o in pool.map(compare, logs):
            total += n
            odd += o
    result = {'files': len(logs), **total, 'differences': dict(odd), 'pyais': pyais.__version__}
    target = HERE / 'results.json'
    document = json.loads(target.read_text()) if target.exists() else {}
    document['ais'] = result
    target.write_text(json.dumps(document, indent=1, ensure_ascii=False) + '\n')
    print(json.dumps(result, indent=1))
