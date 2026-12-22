"""Check a short public log of a merchant ship and ask where its headings and positions come from.

Usage: python3 merchant.py WORK     (needs node, numpy and the TN420 filesets from fetch.py)
Only the log is taken from the 1.1 GB sample. Writes merchant-results.json.

Fixed before the comparison with separate gyros was run:
- A heading is traced if the gyro sent the same value, to 0.1 degrees, in the 2 s before it.
- Control 1 uses gyro values that are 10 to 60 s older. Control 2 traces gyro 2 of TN420 to gyro 1,
  two separate instruments, in blocks as long as this log. Blocks with a heading range of at least
  3 degrees are also counted alone, because this ship swung through 3.8 degrees.
- An INS position is traced if a GPS sentence with the same fix time, altitude and HDOP came within 50 ms.

The two tracing rules follow a first look at this log. Only the comparison with other records can count as a test.
"""
import hashlib
import io
import json
import re
import subprocess
import sys
import urllib.request
import zipfile
from collections import Counter

import numpy as np

from check import HERE, SECOND, arrival, distance, measure, nearest, recording, summary
from fetch import outside

URL = 'https://github.com/JunghyunKimKR/realship-data/releases/download/sample-2025-11-15/SampleDataSet_2025-11-15_heavy_sea.zip'
LOG = '2025-11-15_heavy_sea/data/Logs/Log_Daily_20251115.zip'
SHA256 = '2d30d56a3c9489965a32ad19d2e0d93a4add611ae4ef21ab9e3d2af99d0dedf3'
HEADINGS = ['HEHDT:INTHS', 'HEHDT:EITHS', 'INTHS:EITHS']
POSITIONS = ['GPGGA:INGGA', 'GPRMC:INRMC']
MEMORY = 2 * SECOND


class Remote(io.RawIOBase):
    """Read parts of a file over HTTP."""
    def __init__(self, url):
        self.url, self.at = url, 0
        with self.part(0, 0) as r:
            self.size = int(r.headers['Content-Range'].split('/')[1])

    def part(self, first, last):
        r = urllib.request.urlopen(urllib.request.Request(self.url, headers={'Range': f'bytes={first}-{last}'}), timeout=60)
        if r.status != 206:
            raise RuntimeError('The server sent the whole file.')
        return r

    def readable(self):
        return True

    seekable = readable

    def seek(self, offset, whence=0):
        self.at = offset + (0, self.at, self.size)[whence]
        return self.at

    def readinto(self, target):
        if self.at >= self.size:
            return 0
        with self.part(self.at, min(self.at + len(target), self.size) - 1) as r:
            data = r.read()
        target[:len(data)] = data
        self.at += len(data)
        return len(data)


def download(folder):
    path = folder / 'original.log'
    if not path.exists():
        with zipfile.ZipFile(io.BufferedReader(Remote(URL), 1 << 20)) as sample:
            with zipfile.ZipFile(io.BytesIO(sample.read(LOG))) as inner:
                path.write_bytes(inner.read(inner.namelist()[0]))
    if hashlib.sha256(path.read_bytes()).hexdigest() != SHA256:
        raise RuntimeError('The log differs from the recorded SHA-256.')
    return path


def value(sentence, header):
    if not header.endswith('THS'):
        return measure(sentence, header)
    body = sentence[1:].split('*')[0].split(',')
    good = len(body) == 3 and body[2] == 'A' and re.fullmatch(r'\d{1,3}(\.\d+)?', body[1])
    return (float(body[1]), 0.0, 0.0) if good and intact(sentence) else None


def intact(sentence):
    body, given = sentence[1:].split('*')
    total = 0
    for byte in body.encode('latin1'):
        total ^= byte
    return total == int(given, 16)


def compare(pair, core, rows):
    a, b = (rows[h] for h in pair.split(':'))
    ta, tb = (np.array([r[0] for r in x], np.int64) for x in (a, b))
    ab, gap = nearest(ta, tb)
    ba, _ = nearest(tb, ta)
    i = np.flatnonzero(ab >= 0)
    i = i[ba[ab[i]] == i]
    d = distance(np.array([r[2:4] for r in a])[i], np.array([r[2:4] for r in b])[ab[i]], pair in HEADINGS)
    lines = ''.join(f'{a[x][1]}|{b[y][1]}|{g}\n' for x, y, g in zip(i.tolist(), ab[i].tolist(), gap[i].tolist()))
    c = core['comparison']
    if (c['matched'], c['left'], c['right'], core['pairSha256']) != (len(i), len(a), len(b), hashlib.sha256(lines.encode('latin1')).hexdigest()) \
            or not np.allclose(c['distance'], [d.min(), np.median(d), d.max()], rtol=0, atol=1e-3):
        raise RuntimeError(pair + ': the core and the check differ')
    changes = core['repeats'].get('changes') or {}
    return {'left': len(a), 'right': len(b), 'pairs': len(i), 'difference': summary(d), 'repeatReading': core['reading'],
            'repeatChanges': {k: changes.get(k) for k in ('compared', 'reproduced', 'longestRun')}}


def traced(t, v, gyro_t, gyro_v, older=0):
    """Samples whose value, in tenths, the gyro sent in the 2 s before. Samples without a gyro value are left out."""
    t = t - older * SECOND
    low, high = np.searchsorted(gyro_t, t - MEMORY), np.searchsorted(gyro_t, t, 'right')
    hits = [bool(np.isin(x, gyro_v[i:j])) for x, i, j in zip(v, low, high) if j > i]
    return sum(hits), len(hits)


def tenths(rows):
    return np.array([r[0] for r in rows], np.int64), np.round(np.array([r[2] for r in rows]) * 10).astype(int) % 3600


def swing(v):
    turn = (v - v[0] + 1800) % 3600 - 1800
    return (turn.max() - turn.min()) / 10


def control(work, seconds):
    _, one = recording(work, 156979, ['HEHDT'])
    _, two = recording(work, 156978, ['HEHDT'])
    (t1, v1), (t2, v2) = tenths(one['HEHDT']), tenths(two['HEHDT'])
    shares, block = [], (t2 - t2[0]) // int(seconds * SECOND)
    for part in np.split(np.arange(len(t2)), np.flatnonzero(np.diff(block)) + 1):
        hit, n = traced(t2[part], v2[part], t1, v1)
        if n >= 0.9 * seconds:
            shares.append((hit / n, swing(v2[part])))
    result = {}
    for name, chosen in (('all', [s for s, _ in shares]), ('swing3', [s for s, w in shares if w >= 3])):
        result[name] = {'blocks': len(chosen), 'median': round(float(np.median(chosen)), 4), 'p95': round(float(np.percentile(chosen, 95)), 4),
                        'max': round(max(chosen), 4), 'allTraced': sum(s == 1 for s in chosen)}
    return result


def main():
    work = outside(sys.argv[1])
    folder = work / 'merchant'
    folder.mkdir(parents=True, exist_ok=True)
    wanted = sorted({h for p in HEADINGS + POSITIONS for h in p.split(':')})
    rows, types, out = {h: [] for h in wanted}, Counter(), []
    for line in download(folder).read_text('latin1').splitlines():
        stamp, sentence = line[:23], line[25:]
        t, _ = arrival(f'{stamp[:10]}T{stamp[11:]}Z ')
        if not intact(sentence):
            raise RuntimeError('Checksum error: ' + line)
        header = sentence[1:].split(',')[0]
        types[header] += 1
        out.append(f'{stamp[:10]}T{stamp[11:]}Z DTI: {sentence}\n')
        if header in rows and (found := value(sentence, header)):
            rows[header].append((t, sentence, *found))
    log = folder / 'ship.log'
    log.write_text(''.join(out), 'latin1')
    subprocess.run(['node', HERE / 'merchant.mjs', log, *HEADINGS, *POSITIONS], check=True)
    core = json.loads((folder / 'ship.log.json').read_text())
    if core['counts']['xorValid'] != len(out):
        raise RuntimeError('The core did not read every line.')
    first, last = (arrival(x.split(' ')[0] + ' ')[0] for x in (out[0], out[-1]))
    seconds = (last - first) / SECOND

    gyro = tenths(rows['HEHDT'])
    trace = {}
    for h in ('INTHS', 'EITHS'):
        own = tenths(rows[h])
        trace[h] = {'recent': traced(*own, *gyro), 'older': {s: traced(*own, *gyro, s) for s in range(10, 61, 10)}}
    fields = lambda r: r[1].split(',')
    source = sum(any(abs(g[0] - r[0]) <= SECOND // 20 and [fields(g)[k] for k in (1, 8, 9)] == [fields(r)[k] for k in (1, 8, 9)]
                     for g in rows['GPGGA']) for r in rows['INGGA'])

    # Two sentences with one fix time, one from each GPS receiver.
    def apart(header):
        fixes = {}
        for r in rows[header]:
            fixes.setdefault(fields(r)[1], []).append(r[2:4])
        both = [x for x in fixes.values() if len(x) == 2]
        return {'fixTimes': len(both), **summary(distance(np.array([x[0] for x in both]), np.array([x[1] for x in both]), False))}
    result = {
        'source': URL, 'logSha256': SHA256, 'lines': len(out), 'seconds': seconds, 'headingRange': [float(gyro[1].min()) / 10, float(gyro[1].max()) / 10],
        'coreCounts': {k: core['counts'][k] for k in ('xorValid', 'eligible', 'rejected')},
        'comparisons': {p: compare(p, core['pairs'][p], rows) for p in HEADINGS + POSITIONS},
        'headingTrace': trace, 'separateGyros': control(work, seconds),
        'positionTrace': [source, len(rows['INGGA'])], 'sameFixDistance': {h: apart(h) for h in ('GPGGA', 'INGGA')},
        'sentenceTypes': dict(types.most_common())}
    (HERE / 'merchant-results.json').write_text(json.dumps(result, indent=1) + '\n')
    print(json.dumps({k: v for k, v in result.items() if k != 'sentenceTypes'}, indent=1))


if __name__ == '__main__':
    main()
