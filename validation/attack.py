"""Compare two receivers during the Jammertest 2025 jamming and spoofing tests.

Usage: python3 attack.py WORK        (needs node and numpy)
Downloads the table and the test schedule, rebuilds GGA sentences, runs the
core and repeats its calculation. Writes attack-results.json.
The table holds decoded values. The sentences are rebuilt, not recorded.
"""
import csv
import hashlib
import json
import subprocess
import sys
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np

from check import HERE, distance, measure, nearest
from fetch import curl, digest, outside

SOURCE = json.loads((HERE / 'sources.json').read_text())['jammertest']
AREA = {'2025-09-15': 2, '2025-09-17': 1, '2025-09-18': 1}      # as used by the authors
LOCAL = timedelta(hours=2)
MARGIN, BLOCK = 120, 900
EPOCH = datetime(1970, 1, 1)


def seconds(text):
    return int((datetime.fromisoformat(text) - LOCAL - EPOCH).total_seconds())


def coordinate(text, width, letters):
    value = abs(float(text))
    micro = round(value * 60e6)                                  # recorded resolution, 1e-6 minutes
    if abs(value * 60e6 - micro) > 0.05:
        raise RuntimeError('Coordinate cannot be rebuilt: ' + text)
    return f'{micro // 60000000:0{width}}{micro % 60000000 // 1000000:02}.{micro % 1000000:06},{letters[float(text) < 0]}'


def sentence(second, row):
    clock = datetime.fromtimestamp(second, timezone.utc).strftime('%H%M%S')
    body = ','.join(['GPGGA', clock, coordinate(row['latitude'], 2, 'NS'), coordinate(row['longitude'], 3, 'EW'),
                     row['fix_type'], row['satellites_visible'], row['hdop'], row['altitude'], 'M', '', 'M', '', ''])
    total = 0
    for byte in body.encode():
        total ^= byte
    return f'${body}*{total:02X}'


def load(path):
    """Last row of each receiver in each whole second: {(day, module): {second: (ns, sentence)}}."""
    rows = defaultdict(dict)
    with path.open(newline='') as f:
        for row in csv.DictReader(f):
            if row['ts'][:10] in AREA:
                moment = datetime.fromisoformat(row['ts'])
                second = int((moment.replace(microsecond=0) - EPOCH).total_seconds())
                rows[row['ts'][:10], row['module_id']][second] = (second * 10**9 + moment.microsecond * 1000, row)
    return {key: {s: (t, sentence(s, row)) for s, (t, row) in sorted(v.items())} for key, v in rows.items()}


def sessions(day, folder, observed):
    """Test intervals of the receiver's area and quiet blocks away from every test that day."""
    tests, busy = [], []
    for location in json.loads((folder / f'{day}.json').read_text())['locations']:
        for t in location['tests']:
            kind, start, end = t['test_id'][0], seconds(t['start_time']), seconds(t['end_time'])
            if kind in '123':
                busy.append((start - MARGIN, end + MARGIN))
                if location['location_id'] == AREA[day] and t['test_id'] not in SOURCE['excludedTests']:
                    tests.append(({'1': 'jamming', '2': 'spoofing'}[kind], t['test_id'], start, end))
    first, last = min(observed), max(observed)
    quiet = [('quiet', '', s, s + BLOCK) for s in range(first - first % BLOCK, last, BLOCK)
             if s >= first and s + BLOCK <= last and not any(a < s + BLOCK and s < b for a, b in busy)]
    return sorted(tests + quiet, key=lambda x: (x[2], x[0])), busy


def track(rows, start, end):
    s = np.array([k for k in rows if start <= k < end], np.int64)
    v = np.array([measure(rows[k][1], 'GPGGA')[:2] for k in s.tolist()]).reshape(-1, 2)
    return s, v


def movement(rows, start, end, busy):
    """Largest step between consecutive seconds and largest distance from the last quiet position."""
    s, v = track(rows, start, end)
    if len(s) < 2:
        return {'maxStep': None, 'maxShift': None, 'medianShift': None}
    steps = distance(v[1:], v[:-1], False)[np.diff(s) == 1]
    before = [k for k in rows if k < start and not any(a <= k < b for a, b in busy)][-60:]
    home = np.median([measure(rows[k][1], 'GPGGA')[:2] for k in before], axis=0) if before else None
    shift = None if home is None else distance(v, np.tile(home, (len(v), 1)), False)
    return {'maxStep': round(float(steps.max()), 1) if len(steps) else None,
            'maxShift': None if home is None else round(float(shift.max()), 1),
            'medianShift': None if home is None else round(float(np.median(shift)), 1)}


def pairs(a, b, start, end):
    """The documented pairing rule, computed without the core."""
    A, B = ([rows[k] for k in rows if start <= k < end] for rows in (a, b))
    every = np.unique([t for t, _ in A + B])
    cuts = every[1:][np.diff(every) > 10 * 10**9]
    d, digest_, n = [], hashlib.sha256(), 0
    for part in range(len(cuts) + 1):
        P, Q = ([x for x in rows if np.searchsorted(cuts, x[0], 'right') == part] for rows in (A, B))
        if not P or not Q:
            continue
        tp, tq = np.array([x[0] for x in P], np.int64), np.array([x[0] for x in Q], np.int64)
        pq, gap = nearest(tp, tq)
        qp, _ = nearest(tq, tp)
        i = [k for k in range(len(P)) if pq[k] >= 0 and qp[pq[k]] == k]
        for k in i:
            digest_.update(f'{P[k][1]}|{Q[pq[k]][1]}|{gap[k]}\n'.encode())
        if i:
            value = lambda x: measure(x[1], 'GPGGA')[:2]
            d.append(distance(np.array([value(P[k]) for k in i]), np.array([value(Q[pq[k]]) for k in i]), False))
        n += len(i)
    return n, np.concatenate(d) if d else np.array([]), digest_.hexdigest()


def main(work):
    folder = work / 'jammertest'
    (folder / 'log').mkdir(parents=True, exist_ok=True)
    (folder / 'core').mkdir(exist_ok=True)
    for name, item in SOURCE['files'].items():
        if not (folder / name).exists():
            curl(item['url'], folder / name)
        if digest(folder / name, 'sha256') != item['sha256']:
            raise RuntimeError('Unexpected content: ' + name)
    rows, table = load(folder / 'gps.csv'), []
    for old in [*(folder / 'log').iterdir(), *(folder / 'core').iterdir()]:
        old.unlink()
    for day in AREA:
        a, b = rows[day, '1'], rows[day, '2']
        plan, busy = sessions(day, folder, [*a, *b])
        for kind, test, start, end in plan:
            stamp = datetime.fromtimestamp(start, timezone.utc).strftime('%Y-%m-%dT%H%M')
            name = f'{stamp}_{kind}{test and "_" + test}'
            lines = sorted((t, label, s) for label, r in (('M1', a), ('M2', b)) for k, (t, s) in r.items() if start <= k < end)
            iso = lambda t: datetime.fromtimestamp(t // 10**9, timezone.utc).strftime('%Y-%m-%dT%H:%M:%S') + f'.{t % 10**9:09}Z'
            (folder / 'log' / (name + '.log')).write_text(''.join(f'{iso(t)} {label}: {s}\n' for t, label, s in lines))
            table.append({'name': name, 'day': day, 'kind': kind, 'test': test, 'seconds': end - start, 'range': (start, end), 'lines': len(lines),
                          'receivers': [movement(r, start, end, busy) for r in (a, b)], 'data': (a, b)})
    logs = [str(folder / 'log' / (s['name'] + '.log')) for s in table if s['lines']]
    subprocess.run(['node', HERE / 'attack.mjs', folder / 'core', *logs], check=True)

    quiet, morning = defaultdict(list), defaultdict(list)
    first = {day: min(s['range'][0] for s in table if s['day'] == day and s['kind'] != 'quiet') for day in AREA}
    for s in table:
        a, b = s.pop('data')
        start, end = s.pop('range')
        n, d, hashed = pairs(a, b, start, end)
        core = json.loads((folder / 'core' / (s['name'] + '.log.json')).read_text()) if s['lines'] else {'comparison': None}
        c = core['comparison']
        same = (c is None and n == 0) or (c is not None and c['matched'] == n and core['pairSha256'] == hashed and
                                          (n == 0 or np.allclose(c['distance'], [d.min(), np.median(d), d.max()], rtol=0, atol=1e-3)))
        if not same or (s['lines'] and core['counts']['eligible'] != s['lines']):
            raise RuntimeError(s['name'] + ': the core and the check differ')
        s.update(pairs=n, reading=core.get('reading'), distance=d)
        if s['kind'] == 'quiet':
            quiet[s['day']].append(d)
            if end <= first[s['day']]:
                morning[s['day']].append(d)
    limit = {day: float(np.percentile(np.concatenate(v), 99)) for day, v in quiet.items()}
    # Added after the first run: limits from the quiet blocks before the first test of the day only.
    early = {day: float(np.percentile(np.concatenate(v), 99)) for day, v in morning.items()}
    summary = {}
    for s in table:
        d = s.pop('distance')
        s['distance'] = {'median': round(float(np.median(d)), 2), 'p95': round(float(np.percentile(d, 95)), 2), 'max': round(float(d.max()), 2)} if len(d) else None
        s['distanceMark'] = bool(len(d)) and float(np.percentile(d, 95)) > limit[s['day']]
        s['morningLimitMark'] = bool(len(d)) and float(np.percentile(d, 95)) > early[s['day']]
        s['lossMark'] = s['pairs'] < 0.9 * s['seconds']
        s['impossibleStep'] = any((r['maxStep'] or 0) > 100 for r in s['receivers'])
        s['shifted'] = any((r['maxShift'] or 0) > 1000 for r in s['receivers'])
        g = summary.setdefault(s['kind'], Counter())
        g.update(sessions=1, pairs=s['pairs'], distanceMark=s['distanceMark'], morningLimitMark=s['morningLimitMark'], lossMark=s['lossMark'],
                 anyMark=s['distanceMark'] or s['lossMark'], impossibleStep=s['impossibleStep'], shifted=s['shifted'],
                 impossibleStepWithoutDistanceMark=s['impossibleStep'] and not s['distanceMark'],
                 impossibleStepWithoutAnyMark=s['impossibleStep'] and not (s['distanceMark'] or s['lossMark']))
        g['reading ' + str(s['reading'])] += 1
    document = {'windowMs': 500, 'quietLimitMetres': {k: round(v, 2) for k, v in limit.items()},
                'morningLimitMetres': {k: round(v, 2) for k, v in early.items()}, 'summary': summary, 'sessions': table}
    (HERE / 'attack-results.json').write_text(json.dumps(document, indent=1) + '\n')
    print(json.dumps({k: document[k] for k in ('quietLimitMetres', 'morningLimitMetres', 'summary')}, indent=1))


if __name__ == '__main__':
    main(outside(sys.argv[1]))
