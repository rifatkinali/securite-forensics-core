"""Check the relay search on ship recordings and repeat every result.

Usage: python3 relay.py WORK        (needs the logs from convert.py, the log from merchant.py, node and numpy)
relay.mjs states the variants. This file shares no code with the tool. Writes relay-results.json.
"""
import json
import re
import subprocess
import sys
from collections import Counter
from concurrent.futures import ProcessPoolExecutor

import numpy as np

from check import HERE, SECOND, arrival
from fetch import outside

PAIRS = {p['id']: p for p in json.loads((HERE / 'sources.json').read_text())['pairs'] if p['left']['header'].endswith('HDT')}
MS, PART = 10**6, 275 * SECOND
LAGS = np.arange(-1000, 5001, 50)


def follow(ta, va, sa, tb, vb, sb, da, db):
    """Values are hundredths of a degree. Returns the same tuple as relay.mjs."""
    if db > da:
        return ['finer', None, None, None, None, None]
    slack = 5 if da > db else 0
    i = np.flatnonzero((np.diff(vb) != 0) & (np.diff(sb) == 0)) + 1
    t, v, s = tb[i], vb[i], sb[i]

    def at(lag, same=True):
        when = t - lag * MS
        k = np.searchsorted(ta, when, 'right') - 1
        hit = np.zeros(len(t), bool)
        for back in (0, 1):
            j = np.maximum(k - back, 0)
            ok = (k - back >= 0) & (when - ta[j] <= 2 * SECOND) & ((sa[j] == s) | (not same))
            if not back:
                usable = ok
            d = np.abs(va[j] - v)
            hit |= ok & (np.minimum(d, 36000 - d) <= slack)
        return hit[usable]
    tested = [(lag, at(lag)) for lag in LAGS.tolist()]
    lag, hit = min(tested, key=lambda x: (len(x[1]) - 2 * int(x[1].sum()), abs(x[0]), x[0]))
    ends = np.flatnonzero(~np.concatenate([[False], hit, [False]]))
    run = int(np.diff(ends).max()) - 1
    older = sorted(float(h.mean()) for h in (at(lag + 1000 * x, False) for x in range(10, 61, 10)) if len(h) >= 20)
    usual = older[len(older) // 2] if older else None
    share = hit.mean() if len(hit) else 0
    reading = 'too-few-changes' if len(hit) < 20 else 'not-found' if hit.sum() / len(hit) < 0.95 else \
        'too-steady' if usual is None or usual >= 0.5 else 'repeats'
    return [reading, lag, len(hit), int(hit.sum()), run, usual]


def session(job):
    path, exported = job
    pair, rows, times = PAIRS[path.parent.name], {'left': [], 'right': []}, []
    for line in path.read_text('latin1').splitlines():
        t, rest = arrival(line)
        times.append(t)
        label, sentence = rest.split(': ', 1)
        side = 'left' if label == pair['left']['label'] else 'right'
        m = re.fullmatch(r'\$([A-Z]{5}),(\d{1,3}\.\d\d),T\*([0-9A-F]{2})', sentence)
        if m and m[1] == pair[side]['header'] and int(m[2].replace('.', '')) < 36000 \
                and int(m[3], 16) == np.bitwise_xor.reduce(np.frombuffer(sentence[1:-3].encode(), np.uint8)):
            rows[side].append((t, int(m[2].replace('.', ''))))
    if not rows['left'] or not rows['right']:
        if exported:
            raise RuntimeError(f'{path}: the core found two series')
        return pair['id'], []
    times = np.unique(np.array(times, np.int64))
    cuts = times[1:][np.diff(times) > 10 * SECOND]
    zero = min(rows['left'][0][0], rows['right'][0][0])
    side = {}
    for k, x in rows.items():
        t, v = np.array(x, np.int64).T
        side[k] = t - zero, v, np.searchsorted(cuts, t, 'right')
    digits = lambda v: 2 if (v % 10).any() else 1 if (v % 100).any() else 0
    coarse = lambda x: (x[0], (x[1] + 5) // 10 * 10 % 36000, x[2])
    a, b = side['left'], side['right']
    again = coarse(a)
    again = (again[0] + (300 + np.arange(len(a[0])) * 7919 % 101) * MS, *again[1:])
    tests = [('separate', a, b, digits(a[1]), digits(b[1])), ('separate', b, a, digits(b[1]), digits(a[1])),
             ('coarse', coarse(a), coarse(b), 1, 1), ('coarse', coarse(b), coarse(a), 1, 1), ('relay', a, again, digits(a[1]), 1)]
    out = []
    for variant, x, y, dx, dy in tests:
        out.append([variant, 'all', *follow(*x, *y, dx, dy)])
        for part in range(max(int(a[0][-1]), int(b[0][-1])) // PART + 1):
            p, q = (tuple(c[z[0] // PART == part] for c in z) for z in (x, y))
            if len(p[0]) and len(q[0]):
                out.append([variant, part, *follow(*p, *q, dx, dy)])
    if len(out) != len(exported):
        raise RuntimeError(f'{path}: {len(out)} tests, tool {len(exported)}')
    for mine, tool in zip(out, exported):
        if mine[:7] != tool[:7] or (mine[7] is None) != (tool[7] is None) or (mine[7] is not None and abs(mine[7] - tool[7]) > 1e-9):
            raise RuntimeError(f'{path}: tool {tool}, check {mine}')
    return pair['id'], out


def main():
    work = outside(sys.argv[1])
    folder = work / 'relay'
    folder.mkdir(exist_ok=True)
    logs = [p for k in PAIRS for p in sorted((work / 'log' / k).glob('*.log'))]
    with ProcessPoolExecutor(4) as pool:
        runs = [subprocess.Popen(['node', HERE / 'relay.mjs', folder, *logs[k::4]]) for k in range(4)]
        if any(r.wait() for r in runs):
            raise RuntimeError('The tool stopped.')
        jobs = [(p, json.loads((folder / f'{p.parent.name}_{p.name}.json').read_text())) for p in logs]
        done = list(pool.map(session, jobs, chunksize=2))
    table, full = {}, [0, 0]
    for _, rows in done:          # added after the first run, no limit was changed
        for variant, part, _, _, compared, matched, _, _ in rows:
            if variant == 'coarse' and part != 'all' and compared and compared >= 200:
                full[0] += matched == compared
                full[1] += 1
    for name, rows in done:
        for variant, part, reading, lag, compared, matched, run, older in rows:
            cell = table.setdefault(name, {}).setdefault(variant, {}).setdefault('sessions' if part == 'all' else 'parts', {'readings': Counter(), 'shares': [], 'lags': []})
            cell['readings'][reading] += 1
            if compared and compared >= 20:
                cell['shares'].append(matched / compared)
                cell['lags'].append(lag)
    for variants in table.values():
        for sizes in variants.values():
            for cell in sizes.values():
                s, l = cell.pop('shares'), cell.pop('lags')
                if s:
                    cell.update(medianShare=round(float(np.median(s)), 4), highestShare=round(max(s), 4), lowestShare=round(min(s), 4), lagMs=[min(l), max(l)])
    merchant = json.loads(subprocess.run(['node', HERE.parent / 'tools/relay.mjs', '--json', work / 'merchant/ship.log'], check=True, capture_output=True, text=True).stdout)
    header = {s['id']: s['header'] for s in merchant['series']}
    ship = {f"{header[r['source']]} to {header[r['follower']]}": {k: r[k] for k in ('reading', 'lagMs', 'compared', 'matched', 'run', 'olderShare')} for r in merchant['results']}
    result = {'limits': merchant['limits'], 'tests': sum(len(r) for _, r in done), 'pairs': table, 'coarsePartsWith200Changes': {'allMatched': full[0], 'of': full[1]}, 'merchant': ship}
    (HERE / 'relay-results.json').write_text(json.dumps(result, indent=1) + '\n')
    print(result['tests'], 'tests equal')
    for name, variants in table.items():
        for variant, sizes in variants.items():
            for size, cell in sizes.items():
                print(name, variant, size, {k: dict(v) if k == 'readings' else v for k, v in cell.items()})
    print(json.dumps(ship, indent=1))


if __name__ == '__main__':
    main()
