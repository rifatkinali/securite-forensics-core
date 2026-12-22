"""Measure which known errors the exported core figures show.

Usage: python3 faults.py WORK        (needs numpy, Node.js and the converted logs)
faults.mjs adds errors to real 10-minute windows and runs the unmodified core.
This program sets the limits from the first half of each voyage, counts the
windows outside them in the second half and writes faults-results.json. For one
window per pair it also reads every edited log again, checks the size of the
error that was added and recomputes the core figures without core code.
"""
import json
import subprocess
import sys
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor

import numpy as np

from check import HERE, SECOND, arrival, distance, measure, nearest
from fetch import outside


def chosen():
    """Different devices with the same sentence type."""
    pairs = json.loads((HERE / 'sources.json').read_text())['pairs']
    return [p for p in pairs if p['left']['fileset'] != p['right']['fileset'] and p['left']['header'][2:] == p['right']['header'][2:]]


def rows(path, pair):
    """Arrival times and values per side. Lines stay in file order."""
    sides = {pair[s]['label']: i for i, s in enumerate(('left', 'right'))}
    out = [[], []]
    for line in path.read_text('latin1').splitlines():
        stamp, label, sentence = line.split(' ', 2)
        i = sides[label[:-1]]
        t, _ = arrival(stamp + ' ' + sentence)
        value = measure(sentence, pair[('left', 'right')[i]]['header'])
        if t is not None and value:
            out[i].append((t, value[0], value[1], sentence))
    return out


def figures(left, right, times, heading):
    """Matched pairs, distances and time differences by the documented rules."""
    cuts = times[1:][np.diff(times) > 10 * SECOND]
    ta, tb = (np.array([r[0] for r in x], np.int64) for x in (left, right))
    va, vb = (np.array([r[1:3] for r in x]) for x in (left, right))
    ga, gb = (np.searchsorted(cuts, t, 'right') for t in (ta, tb))
    d, dt = [], []
    for g in np.intersect1d(ga, gb):
        a, b = np.flatnonzero(ga == g), np.flatnonzero(gb == g)
        (i, _), (j, _) = nearest(ta[a], tb[b]), nearest(tb[b], ta[a])
        k = np.flatnonzero((i >= 0) & (j[i] == np.arange(len(a))))
        d.append(distance(va[a[k]], vb[b[i[k]]], heading))
        dt.append(np.abs(ta[a[k]] - tb[b[i[k]]]) / 1e6)
    d, dt = np.concatenate(d), np.concatenate(dt)
    return len(d), [d.min(), np.median(d), d.max()], [dt.min(), np.median(dt), dt.max()]


def verify(job):
    """Reread every edited log of the kept window."""
    pair, work = job
    heading = pair['left']['header'].endswith('HDT')
    folder, data = work / 'faults' / pair['id'], json.loads((work / 'faults' / (pair['id'] + '.json')).read_text())
    row = data['test'][7]
    base = rows(folder / 'untouched.log', pair)
    done = 0

    def stop(name, what):
        raise RuntimeError(f"{pair['id']} {name}: {what}")
    # One unit of the last printed digit, in metres or degrees.
    first = base[1][0][3].split(',')
    last = 10.0 ** -len((first[1] if heading else first[2]).partition('.')[2]) * (1 if heading else 1853.3)
    for name, core in [('untouched', row['untouched']), *row['faults'].items()]:
        path = folder / (name + '.log')
        left, right = rows(path, pair)
        stamps = (line.split(' ', 1)[0] for line in path.read_text('latin1').splitlines())
        times = np.unique([t for s in stamps if (t := arrival(s + ' ')[0]) is not None])
        if 'refused' in core:
            stop(name, core['refused'])
        n, d, dt = figures(left, right, times, heading)
        if n != core['matched'] or not np.allclose(d, core['distance'], rtol=1e-6, atol=2e-5) or not np.allclose(dt, core['deltaMs'], atol=1e-6):
            stop(name, f'the core and the check differ: {core} {n} {d} {dt}')
        # The error that was added, measured on the sentences themselves.
        kind, _, size = name.partition('_')
        if kind in ('offset', 'drift', 'common', 'freeze'):
            if len(right) != len(base[1]) or [r[0] for r in right] != [r[0] for r in base[1]]:
                stop(name, 'arrival times changed')
            size = float(size)
            for i, side in enumerate((left, right)):
                moved = distance(np.array([r[1:3] for r in side]), np.array([r[1:3] for r in base[i]]), heading)
                start = base[1][0][0] // (600 * SECOND) * 600 * SECOND
                part = np.array([(r[0] - start) / (600 * SECOND) for r in side])
                if kind == 'freeze':
                    inside = (part >= 0.4) & (part < 0.4 + size / 600)
                    held = {r[1:3] for r, k in zip(side, inside) if k}
                    if i and len(held) != 1 or (moved[~inside] > 0).any() or not i and moved.any():
                        stop(name, 'freeze not as stated')
                    continue
                want = size * part if kind == 'drift' else np.full(len(side), size)
                if i == 0 and kind != 'common':
                    want = want * 0
                if (np.abs(moved - want) > 1.5 * last + 2e-3 * want).any():
                    stop(name, f'error size not as stated, off by {np.abs(moved - want).max()}')
        elif left != base[0]:
            stop(name, 'left series changed')
        elif kind == 'delay':
            late = {(r[0] + round(float(size) * SECOND), r[3]) for r in base[1]}
            end = (base[1][0][0] // (600 * SECOND) + 1) * 600 * SECOND
            if not {x for x in late if x[0] < end} <= {(r[0], r[3]) for r in right}:
                stop(name, 'delay not as stated')
        elif kind == 'loss':
            if not {r[0] for r in right} <= {r[0] for r in base[1]} or abs(1 - len(right) / len(base[1]) - float(size) / 100) > 0.1:
                stop(name, 'loss not as stated')
        elif kind == 'copy':
            source = {(r[0] + 6 * SECOND // 10, r[3].split(',', 1)[1][:-3]) for r in base[0]}
            seen = [(r[0], r[3].split(',', 1)[1][:-3]) in source for r in right]
            if size in ('exact', 'lost10') and np.mean(seen) < 0.98:
                stop(name, 'copy not as stated')
        done += 1
    return done


def summarise(pair, work):
    data = json.loads((work / 'faults' / (pair['id'] + '.json')).read_text())
    good = [w for w in data['calibration'] if 'refused' not in w]
    limits = {'median': [f([w['distance'][1] for w in good]) for f in (min, max)],
              'max': max(w['distance'][2] for w in good),
              'time': [f([w['deltaMs'][1] for w in good]) for f in (min, max)],
              'matched': min(w['matched'] for w in good)}

    def flags(w):
        if 'refused' in w:
            return 'X'
        found = ''
        if not limits['median'][0] <= w['distance'][1] <= limits['median'][1] or w['distance'][2] > limits['max']:
            found += 'D'
        if not limits['time'][0] <= w['deltaMs'][1] <= limits['time'][1]:
            found += 'T'
        if w['matched'] < limits['matched']:
            found += 'L'
        if w['reading'] in ('sustained', 'partial'):
            found += 'R'
        return found
    untouched = [flags(w['untouched']) for w in data['test']]
    names = list(data['test'][0]['faults'])
    faults = {n: [flags(w['faults'][n]) for w in data['test']] for n in names}
    out = {'pair': pair['id'], 'unit': 'deg' if pair['left']['header'].endswith('HDT') else 'm',
           'windows': data['windows'], 'usable': data['usable'], 'calibration': len(good), 'test': len(untouched),
           'refused': sum(f == 'X' for x in [untouched, *faults.values()] for f in x),
           'limits': limits, 'untouched': untouched, 'faults': {}}
    for n, found in faults.items():
        out['faults'][n] = {'flagged': sum(bool(f) for f in found),
                            'added': sum(bool(f) and not u for f, u in zip(found, untouched)),
                            **{k: sum(k in f for f in found) for k in 'DTLR'}}
    out['detectable'] = {}
    for kind in ('offset', 'drift', 'freeze', 'delay', 'loss'):
        smallest = None
        for n in reversed([n for n in names if n.startswith(kind + '_')]):
            if out['faults'][n]['flagged'] < 0.95 * len(untouched):
                break
            smallest = float(n.partition('_')[2])
        out['detectable'][kind] = smallest
    return out


def main():
    work = outside(sys.argv[1])
    pairs = chosen()
    todo = [p['id'] for p in pairs if not (work / 'faults' / (p['id'] + '.json')).exists()]
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(lambda i: subprocess.run(['node', str(HERE / 'faults.mjs'), str(work), i], check=True), todo))
    with ProcessPoolExecutor(4) as pool:
        checked = sum(pool.map(verify, [(p, work) for p in pairs]))
    results = [summarise(p, work) for p in pairs]
    total = {}
    for unit in ('m', 'deg'):
        some = [r for r in results if r['unit'] == unit]
        tests = sum(r['test'] for r in some)
        quiet = [sum(bool(f) for f in r['untouched']) for r in some]
        total[unit] = {'pairs': len(some), 'test': tests, 'falseAlarms': sum(quiet), 'faults': {}}
        for n in some[0]['faults']:
            shares = [r['faults'][n]['flagged'] / r['test'] for r in some]
            total[unit]['faults'][n] = {
                'flagged': sum(r['faults'][n]['flagged'] for r in some), 'added': sum(r['faults'][n]['added'] for r in some),
                'missed': tests - sum(r['faults'][n]['flagged'] for r in some),
                'lowestPair': round(min(shares), 3), 'highestPair': round(max(shares), 3)}
    text = json.dumps({'logsChecked': checked, 'total': total, 'pairs': results}, indent=1)
    (HERE / 'faults-results.json').write_text(text + '\n')
    print(f'{checked} edited logs read again, all as stated and equal to the core.')
    for unit, t in total.items():
        print(unit, t['pairs'], 'pairs,', t['test'], 'windows, untouched flagged', t['falseAlarms'])
        for n, v in t['faults'].items():
            print(f"  {n:18} flagged {v['flagged']:4} added {v['added']:4} pairs {v['lowestPair']:.2f}-{v['highestPair']:.2f}")


if __name__ == '__main__':
    main()
