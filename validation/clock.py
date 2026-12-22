"""Compare the time printed in each GNSS sentence with the logger arrival, using TU1.

Usage: python3 clock.py WORK        (needs the files from fetch.py, node and numpy)
Clock A is the printed fix time, clock B the logger time. One event is one fix.
Every core result is repeated here. Writes clock-results.json.
"""
import json
import subprocess
import sys
from concurrent.futures import ProcessPoolExecutor

import numpy as np

from check import HERE, SECOND, recording
from fetch import outside

DAY = 86400000
LIMIT = 1000                         # TU1 accepts 2,000 rows, two per event


def feed(job):
    work, cruise, side = job
    _, found = recording(work, side['fileset'], [side['header']])
    days, skipped = {}, {'otherDay': 0, 'repeatedFix': 0, 'notIncreasing': 0}
    for t, _, _, _, clock in found[side['header']]:
        arrival, fix = t // 10**6, round(clock * 1000)
        day, b = divmod(arrival, DAY)
        if abs(b - fix) > DAY // 2:
            skipped['otherDay'] += 1
            continue
        events = days.setdefault(day, [])
        if events and fix <= events[-1][0]:
            skipped['repeatedFix' if fix == events[-1][0] else 'notIncreasing'] += 1
        elif events and b <= events[-1][1]:
            skipped['notIncreasing'] += 1
        else:
            events.append((fix, b))
    folder, results = work / 'clock', []
    for day, events in sorted(days.items()):
        if len(events) < 2:
            continue
        every = np.array([b - a for a, b in events])
        keep = [events[i] for i in np.unique(np.linspace(0, len(events) - 1, min(LIMIT, len(events))).round().astype(int))]
        name = f"{cruise}_{side['label']}_{np.datetime64(day, 'D')}.csv"
        rows = [f'f{i},{c},{e[j]},day' for j, c in enumerate('AB') for i, e in enumerate(keep)]
        (folder / name).write_text('event_id,clock,ms,segment\n' + '\n'.join(rows) + '\n')
        subprocess.run(['node', HERE / 'clock.mjs', folder / name], check=True)
        core = json.loads((folder / (name + '.json')).read_text())
        d = [b - a for a, b in keep]
        low, high = min(d), max(d)
        smallest = -((low - high) // 2)
        states = {}
        for bound, r in core.items():
            e = None if bound == 'null' else int(bound)
            fits = e is not None and high - e <= low + e
            state = 'unknown' if e is None else 'compatible' if fits else 'inconsistent'
            expected = (len(d), d, [y - x for x, y in zip(d, d[1:])], state, high - e if fits else None, low + e if fits else None, smallest, high - low)
            if expected != tuple(r[k] for k in ('pairs', 'deltas', 'changes', 'state', 'lowMs', 'highMs', 'minErrorMs', 'spanMs')):
                raise RuntimeError(f'{name} bound {bound}: the core and the check differ')
            states[bound] = state
        results.append({'cruise': cruise, 'feed': side['label'], 'day': str(np.datetime64(day, 'D')), 'fixes': len(events), 'events': len(d),
                        'offsetMs': [low, round(float(np.median(d))), high], 'smallestBoundMs': smallest, 'states': states,
                        'allFixesMs': [int(every.min()), round(float(np.median(every))), int(every.max())]})
    return f"{cruise} {side['label']}", skipped, results


if __name__ == '__main__':
    work = outside(sys.argv[1])
    (work / 'clock').mkdir(exist_ok=True)
    feeds = {}
    for pair in json.loads((HERE / 'sources.json').read_text())['pairs']:
        for side in (pair['left'], pair['right']):
            if side['header'].endswith('GGA'):
                cruise = pair['id'].split('_')[0]
                feeds[cruise, side['label']] = (work, cruise, side)
    with ProcessPoolExecutor(3) as pool:
        done = list(pool.map(feed, feeds.values()))
    results = [r for _, _, rows in done for r in rows]
    (HERE / 'clock-results.json').write_text(json.dumps({'skipped': {n: s for n, s, _ in done}, 'sessions': results}, indent=1) + '\n')
    for n, s, rows in done:
        print(n, len(rows), 'days', s, 'offset', min(r['offsetMs'][0] for r in rows), sorted(r['offsetMs'][1] for r in rows)[len(rows) // 2],
              max(r['offsetMs'][2] for r in rows), 'smallest bound', min(r['smallestBoundMs'] for r in rows), max(r['smallestBoundMs'] for r in rows))
