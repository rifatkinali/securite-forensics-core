"""Recompute every comparison from the original recordings and compare with the core.

Usage: python3 check.py WORK        (needs numpy)
This file shares no code with the core or convert.py. It parses the original
files, applies the documented rules and writes results.json. Any difference in
pairs, sentence bytes, time differences or distances ends in an error.
"""
import hashlib
import json
import re
import sys
from calendar import timegm
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
SECOND = 10**9
WINDOW = SECOND // 2
LOGGER = [re.compile(p) for p in (
    r'(?P<y>\d{4})-(?P<m>\d\d)-(?P<d>\d\d)T(?P<H>\d\d):(?P<M>\d\d):(?P<S>\d\d)\.(?P<f>\d+)Z (?P<s>.*)',
    r'NAV (?P<y>\d{4})/(?P<m>\d\d)/(?P<d>\d\d) (?P<H>\d\d):(?P<M>\d\d):(?P<S>\d\d)\.(?P<f>\d+) \S+ ?(?P<s>.*)',
    r'(?P<m>\d\d)/(?P<d>\d\d)/(?P<y>\d{4}),(?P<H>\d\d):(?P<M>\d\d):(?P<S>\d\d)\.(?P<f>\d+),(?P<s>.*)')]
ANGLE = re.compile(r'\d{1,3}(\.\d{1,9})?')


def arrival(line):
    m = next(filter(None, (p.fullmatch(line) for p in LOGGER)))
    if m['S'] == '60':
        return None, m['s']
    day = timegm((int(m['y']), int(m['m']), int(m['d']), 0, 0, 0))
    return (day + int(m['H']) * 3600 + int(m['M']) * 60 + int(m['S'])) * SECOND + int(m['f'].ljust(9, '0')), m['s']


def measure(sentence, header):
    """Value and GNSS time of day, or None for a sentence that is not eligible."""
    m = re.fullmatch(r'\$([^*]*)\*([0-9A-Fa-f]{2})', sentence)
    if not m or not m[1].startswith(header + ','):
        return None
    total = 0
    for byte in m[1].encode('latin1'):
        total ^= byte
    v = m[1].split(',')
    if total != int(m[2], 16):
        return None
    if header.endswith('HDT'):
        good = len(v) == 3 and v[2] == 'T' and ANGLE.fullmatch(v[1]) and float(v[1]) < 360
        return (float(v[1]), 0.0, 0.0) if good else None
    if header.endswith('RMC'):
        if v[2] != 'A' or not 12 <= len(v) <= 14 or (len(v) > 12 and v[12] not in tuple('ADFRP')) or (len(v) > 13 and v[13] != 'S'):
            return None
        q = v[3:7]
    else:
        if len(v) != 15 or v[6] not in tuple('12345'):
            return None
        q = v[2:6]
    if not (re.fullmatch(r'\d{4}(\.\d{1,9})?', q[0]) and re.fullmatch(r'\d{5}(\.\d{1,9})?', q[2]) and q[1] in tuple('NS') and q[3] in tuple('EW')):
        return None
    lat = int(q[0][:2]) + float(q[0][2:]) / 60
    lon = int(q[2][:3]) + float(q[2][3:]) / 60
    clock = int(v[1][:2]) * 3600 + int(v[1][2:4]) * 60 + float(v[1][4:])
    return -lat if q[1] == 'S' else lat, -lon if q[3] == 'W' else lon, clock


def recording(work, fileset, headers):
    folder = work / 'raw' / str(fileset) / 'data'

    def order(path):
        date = re.search(r'20\d\d-\d\d-\d\d|20\d{6}.?\d*', path.name)[0]
        return re.sub(r'\D', '', date), not re.match('RR2312|SR2409', path.name)
    times, found, last = [], {h: [] for h in headers}, 0
    needles = ['$' + h + ',' for h in headers]
    for path in sorted(folder.iterdir(), key=order):
        with path.open(encoding='latin1', newline='\n') as f:
            for line in f:
                if not any(n in line for n in needles):
                    continue
                t, sentence = arrival(line.rstrip('\r\n'))
                if t is None:
                    continue
                if t < last:                       # hour field one hour behind
                    continue
                last = t
                times.append(t)
                for h in headers:
                    if sentence.startswith('$' + h + ',') and (value := measure(sentence, h)):
                        found[h].append((t, sentence, *value))
    return times, found


def nearest(t, u):
    """Index of the unique nearest arrival inside the window, otherwise -1."""
    far, j = 4 * 10**18, np.searchsorted(u, t)
    before = np.where(j > 0, t - u[np.maximum(j - 1, 0)], far)
    after = np.where(j < len(u), u[np.minimum(j, len(u) - 1)] - t, far)
    gap = np.minimum(before, after)
    when = u[np.where(before <= after, np.maximum(j - 1, 0), np.minimum(j, len(u) - 1))]
    first = np.searchsorted(u, when)
    repeated = np.searchsorted(u, when, 'right') - first > 1
    return np.where((before == after) | repeated | (gap > WINDOW), -1, first), gap


def distance(p, q, heading):
    if heading:
        d = np.abs(p[:, 0] - q[:, 0])
        return np.minimum(d, 360 - d)
    # Angle between unit vectors. The core uses the haversine.
    def unit(v):
        lat, lon = np.radians(v[:, 0]), np.radians(v[:, 1])
        return np.stack([np.cos(lat) * np.cos(lon), np.cos(lat) * np.sin(lon), np.sin(lat)], 1)
    a, b = unit(p), unit(q)
    return 6371000 * np.arctan2(np.linalg.norm(np.cross(a, b), axis=1), (a * b).sum(1))


def summary(d):
    return {'median': round(float(np.median(d)), 4), 'p95': round(float(np.percentile(d, 95)), 4), 'max': round(float(d.max()), 4)}


def check(pair, work):
    left, right = pair['left'], pair['right']
    heading = left['header'].endswith('HDT')
    if left['fileset'] == right['fileset']:
        times, found = recording(work, left['fileset'], [left['header'], right['header']])
        A, B = found[left['header']], found[right['header']]
    else:
        times, found = recording(work, left['fileset'], [left['header']])
        more, other = recording(work, right['fileset'], [right['header']])
        times, A, B = times + more, found[left['header']], other[right['header']]
    info = json.loads((work / 'log' / (pair['id'] + '.json')).read_text())
    length = info['blockHours'] * 3600 * SECOND
    times = np.unique(np.array(times, np.int64))
    cuts = times[1:][(np.diff(times) > 10 * SECOND) & (times[1:] // length == times[:-1] // length)]

    def table(rows):
        t = np.array([r[0] for r in rows], np.int64)
        return t, np.array([r[2:4] for r in rows]), t // length * 10000 + np.searchsorted(cuts, t, 'right')
    (ta, va, ga), (tb, vb, gb) = table(A), table(B)

    blocks, gathered, fix = {}, [], []
    for group in np.unique(np.concatenate([ga, gb])):
        ia, ib = np.flatnonzero(ga == group), np.flatnonzero(gb == group)
        name = str(np.datetime64(int(group // 10000) * length, 'ns'))[:13]
        block = blocks.setdefault(name, {'n': 0, 'same': 0, 'hash': hashlib.sha256(), 'd': []})
        if not len(ia) or not len(ib):
            continue
        ab, gap = nearest(ta[ia], tb[ib])
        ba, _ = nearest(tb[ib], ta[ia])
        i = np.flatnonzero(ab >= 0)
        i = i[ba[ab[i]] == i]
        d = distance(va[ia[i]], vb[ib[ab[i]]], heading)
        block['n'] += len(i)
        block['d'].append(d)
        gathered.append(d)
        for x, y, g in zip(ia[i].tolist(), ib[ab[i]].tolist(), gap[i].tolist()):
            p, q = A[x], B[y]
            block['hash'].update(f'{p[1]}|{q[1]}|{g}\n'.encode('latin1'))
            block['same'] += p[1][7:-3] == q[1][7:-3]
            fix.append(q[4] - p[4])

    refused, reading, copies, windows, excluded = Counter(), Counter(), Counter(), Counter(), Counter()
    runs, shares, single, total = [0], [0.0], 0, 0
    exports = {p.name: json.loads(p.read_text()) for p in (work / 'core' / pair['id']).iterdir()}
    expected = [p.name + '.json' for p in (work / 'log' / pair['id']).iterdir()]
    if sorted(exports) != sorted(expected):
        raise RuntimeError(pair['id'] + ': core results are missing or stale')
    for name, core in exports.items():
        if name.endswith('.unedited.json'):
            refused[core.get('refused', 'accepted')] += 1
            continue
        if 'refused' in core:
            raise RuntimeError(f"{pair['id']} {name}: {core['refused']}")
        mine = blocks.get(name[:13], {'n': 0})
        for e in core['excluded']:
            excluded[e['reason']] += e['count']
        c = core['comparison']
        if c is None:
            single += 1
            if mine['n']:
                raise RuntimeError(f"{pair['id']} {name}: the core found one series")
            continue
        same = c['matched'] == mine['n'] and c['identical'] == mine.get('same', 0)
        if same and mine['n']:
            d = np.concatenate(mine['d'])
            same = core['pairSha256'] == mine['hash'].hexdigest() and np.allclose(c['distance'], [d.min(), np.median(d), d.max()], rtol=0, atol=1e-3)
        if not same:
            raise RuntimeError(f"{pair['id']} {name}: core {c['matched']} pairs, check {mine['n']} pairs")
        total += c['matched']
        reading[core['reading']] += 1
        copies[f"{core['copy']['reading']} at {core['copy']['lagMs']} ms"] += 1
        windows.update(core['windows'])
        if changes := core['repeats'].get('changes'):
            runs.append(changes['longestRun'])
            if changes['compared']:
                shares.append(changes['reproduced'] / changes['compared'])
    d = np.concatenate(gathered)
    if total != len(d):
        raise RuntimeError(pair['id'] + ': totals differ')
    result = {'id': pair['id'], **info, 'blocksWithBothSeries': sum(reading.values()), 'left': len(A), 'right': len(B), 'pairs': total,
              'unit': 'degrees' if heading else 'metres', 'difference': summary(d), 'pairsByWindowMs': dict(windows),
              'excluded': dict(excluded), 'repeatReadings': dict(reading), 'longestRepeatRun': max(runs), 'largestRepeatShare': round(max(shares), 4),
              'delayedCopyReadings': dict(copies), 'uneditedBlocks': dict(refused)}
    if not heading:
        # Do paired arrivals carry the same GNSS fix? Compare with pairing on the reported time.
        offset = (np.array(fix) + 43200) % 86400 - 43200
        def by_time(rows):
            day = np.array([round((r[0] / SECOND - r[4]) / 86400) for r in rows])
            keys, first = np.unique(np.round((day * 86400 + np.array([r[4] for r in rows])) * 10).astype(np.int64), return_index=True)
            return keys, np.array([r[2:4] for r in rows])[first]
        (ka, pa), (kb, pb) = by_time(A), by_time(B)
        _, x, y = np.intersect1d(ka, kb, return_indices=True)
        result['pairsWithSameFixTime'] = int((np.abs(offset) < 0.05).sum())
        result['matchedByFixTime'] = {'pairs': len(x), **summary(distance(pa[x], pb[y], False))}
    return result


if __name__ == '__main__':
    work = Path(sys.argv[1]).resolve()
    pairs = json.loads((HERE / 'sources.json').read_text())['pairs']
    # The largest comparison needs about 3 GB of memory. Raise the count if you have more.
    with ProcessPoolExecutor(2) as pool:
        results = []
        for r in pool.map(check, pairs, [work] * len(pairs)):
            results.append(r)
            print(r['id'], r['pairs'], 'pairs equal', r['difference'], r['repeatReadings'], flush=True)
    target = HERE / 'results.json'
    document = json.loads(target.read_text()) if target.exists() else {}
    core = hashlib.sha256((HERE.parent / 'core/SHA256SUMS').read_bytes()).hexdigest()
    document.update({'coreManifestSha256': core, 'windowMs': 500, 'totalPairs': sum(r['pairs'] for r in results), 'comparisons': results})
    target.write_text(json.dumps(document, indent=1, ensure_ascii=False) + '\n')
    print(document['totalPairs'], 'pairs in total. Every pair equals the core export.')
