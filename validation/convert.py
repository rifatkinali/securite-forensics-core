"""Write one ISO Z text log per comparison and time block for the core.

Usage: python3 convert.py WORK
The core reads "<ISO time>Z <label>: <sentence>". Only the logger prefix is
rewritten. Sentence bytes stay as recorded, damaged sentences included.
"""
import heapq
import json
import re
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from fetch import HERE, outside

LIMIT = 99000                       # the core accepts 100,000 eligible observations
HOURS = (24, 12, 8, 6, 4, 3, 2, 1)


def files(folder):
    """Recorder files in time order. A file of the previous cruise can share a date."""
    # The manifest names the files, so an unfinished download stops here.
    paths = [folder / line.split(None, 1)[1] for line in (folder / 'manifest-md5.txt').read_text().splitlines()]
    cruise = max(p.name.split('_')[0] for p in paths)

    def key(path):
        y, m, d, rest = re.search(r'(20\d\d)-?(\d\d)-?(\d\d)(?:[-_](\d+))?', path.name).groups()
        return y + m + d, path.name.split('_')[0] == cruise, rest or ''
    return sorted(paths, key=key)


def split(line):
    """Return (time, sentence) for the three logger prefixes."""
    if line[4:5] == b'-':                                    # 2024-02-11T00:00:00.010612Z $..
        end = line.index(b'Z ')
        return line[:end], line[end + 2:]
    if line[2:3] == b'/':                                    # 07/18/2023,00:00:01.520,$..
        return line[6:10] + b'-' + line[:2] + b'-' + line[3:5] + b'T' + line[11:23], line[24:]
    if line[:4] == b'NAV ':                                  # NAV 2025/01/09 18:00:00.389 DEV $..
        sentence = line[28:].partition(b' ')[2]
        return line[4:8] + b'-' + line[9:11] + b'-' + line[12:14] + b'T' + line[15:27], sentence
    raise ValueError('Unknown prefix: ' + repr(line[:60]))


def stream(folder, sides, rank, stats, keep):
    needles = [('$' + s['header'] + ',').encode() for s in sides]
    label = sides[0]['label'].encode()
    last, n = b'', 0
    for path in files(folder):
        with path.open('rb') as f:
            for line in f:
                if not any(x in line for x in needles):
                    continue
                time, sentence = split(line.rstrip(b'\r\n'))
                stats['lines'] += 1
                n += 1
                if time[17:19] == b'60':                     # not a valid time, left to the core
                    stats['second60'] += 1
                elif time < last:                            # hour field one hour behind
                    stats['backward'] += 1
                    if not keep:
                        continue
                else:
                    last = time
                yield last, rank, n, time + b'Z ' + label + b': ' + sentence + b'\n'


def convert(pair, work):
    a, b = pair['left'], pair['right']
    sources = [[a, b]] if a['fileset'] == b['fileset'] else [[a], [b]]

    def hourly(keep):
        stats = {'lines': 0, 'second60': 0, 'backward': 0}
        hours = {}
        parts = (stream(work / 'raw' / str(s[0]['fileset']), s, i, stats, keep) for i, s in enumerate(sources))
        for time, _, _, line in heapq.merge(*parts):
            hours.setdefault(time[:13].decode(), []).append(line)
        return hours, stats

    def blocks(hours, length):
        out = {}
        for hour in sorted(hours):
            out.setdefault(f'{hour[:10]}T{int(hour[11:]) // length * length:02}', []).extend(hours[hour])
        return out

    hours, stats = hourly(False)
    for length in HOURS:
        parts = blocks(hours, length)
        if max(map(len, parts.values())) <= LIMIT:
            break
    out = work / 'log' / pair['id']
    out.mkdir(parents=True, exist_ok=True)
    for old in out.iterdir():
        old.unlink()
    for name, lines in parts.items():
        (out / (name + '.log')).write_bytes(b''.join(lines))
    if stats['backward']:
        # Keep the unedited block as well, to record how the core treats it.
        for name, lines in blocks(hourly(True)[0], length).items():
            if lines != parts.get(name):
                (out / (name + '.unedited')).write_bytes(b''.join(lines))
    info = {'blockHours': length, 'blocks': len(parts), **stats}
    (work / 'log' / (pair['id'] + '.json')).write_text(json.dumps(info))
    return pair['id'], info


if __name__ == '__main__':
    work = outside(sys.argv[1])
    pairs = json.loads((HERE / 'sources.json').read_text())['pairs']
    with ProcessPoolExecutor(3) as pool:
        for name, info in pool.map(convert, pairs, [work] * len(pairs)):
            print(name, info, flush=True)
