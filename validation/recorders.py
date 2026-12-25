"""Check two published recordings of ships: 12 hours of a voyage data recorder and 1 hour of a chart program.

Usage: python3 recorders.py FOLDER_OF_VDR_FILES RECORDING.cevdr [TIME_OF_EVENT]        (needs node)
Neither recording is stored here and the ships are not named. Writes recorders-results.json with totals only.

Recorder: this program reads every line on its own and compares kept lines, times and places with the import.
Chart program: its binary file is turned into a text log here, because the tools do not read it. The layout was
worked out from this one file: the header holds the year, month, day, hour and the start of each minute, and each
record holds two bytes of milliseconds within the minute, a letter, the length and one sentence.
For both, heading changes, clock differences and pauses of the report are compared with a calculation from the lines.
"""
import hashlib
import json
import re
import statistics
import struct
import subprocess
import sys
import tempfile
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
TOOLS = HERE.parent / 'tools'
ZERO = datetime(1970, 1, 1, tzinfo=timezone.utc)
VDR = re.compile(rb'(\d{4})/(\d\d)/(\d\d) (\d\d):(\d\d):(\d\d)\.(\d{3}),(\d\d),(.*)', re.S)


def node(*args):
    return subprocess.run(['node', *map(str, args)], capture_output=True, text=True, check=True).stdout


def same(what, a, b):
    if a != b:
        raise SystemExit(f'{what}: this program {str(a)[:300]}, the tool {str(b)[:300]}')


def good(sentence):
    m = re.fullmatch(rb'[$!]([^*]+)\*([0-9A-Fa-f]{2})\s*', sentence)
    total = 0
    for byte in m[1] if m else b'':
        total ^= byte
    return m[1].decode().split(',') if m and total == int(m[2], 16) else None


def milliseconds(y, mo, d, h, mi, s, ms):
    t = datetime(y, mo, d, h, mi, s, tzinfo=timezone.utc)
    return (t - ZERO) // timedelta(milliseconds=1) + ms


def look(rows, log):
    """Compare the report on one log with a calculation from (milliseconds, sentence)."""
    r = json.loads(node(TOOLS / 'report.mjs', '--json', log))
    senders, clock, times = Counter(), {}, {}
    heading = {}
    for t, sentence in rows:
        f = good(sentence)
        if not f:
            continue
        kind = f[0]
        if kind.endswith(('HDT', 'THS')) and f[1] and (kind.endswith('HDT') or f[2] == 'A'):
            heading.setdefault(kind, []).append((t, float(f[1])))
        elif not (kind.endswith('GGA') and f[2] and f[6] != '0' or kind.endswith('RMC') and f[2] == 'A'):
            continue
        senders[kind] += 1
        times.setdefault(kind, []).append(t)
        if kind.endswith(('GGA', 'RMC')):
            s = f[1]
            inside = (int(s[:2]) * 3600 + int(s[2:4]) * 60) * 1000 + round(float(s[4:]) * 1000)
            clock.setdefault(kind, []).append((t - inside + 43200000) % 86400000 - 43200000)
    same('Messages', dict(senders), {s['header']: s['count'] for s in r['series']})
    names = {s['id']: s['header'] for s in r['series']}
    same('Pauses above 10 s', sorted((k, a, b) for k, x in times.items() for a, b in zip(x, x[1:]) if b - a > 10000),
         sorted((names[s['id']], int(s['from']) // 1000000, int(s['to']) // 1000000) for s in r['silences'] if s['id']))
    for s in r['time']['senders']:
        if abs(statistics.median(clock[names[s['id']]]) / 1000 - s['typical']) > 0.0151:
            raise SystemExit('Clock ' + names[s['id']])
    # Every change of heading must stand in the lines with these values at these times.
    quantities = {q['id']: q for q in r['changes']['quantities']}
    turns = [c for c in r['changes']['list'] if c['what'] == 'heading']
    known = {k: dict(v) for k, v in heading.items()}
    for c in turns:
        values = [k for k in known if all(known[k].get(int(c[e]['ns']) // 1000000) == c[e]['v'] for e in ('from', 'to'))]
        if not values:
            raise SystemExit('A change of heading is not in the lines')
    return r, {'minutes': round((rows[-1][0] - rows[0][0]) / 60000), 'messages': dict(senders), 'pauses': len(r['silences']),
               'clockSeconds': {names[s['id']]: s['typical'] for s in r['time']['senders']}, 'headingChanges': len(turns),
               'otherChanges': dict(Counter(c['what'] for c in r['changes']['list'] if c['what'] != 'heading'))}


def recorder(folder, work):
    files = sorted(p for p in Path(folder).iterdir() if p.is_file())
    out = work / 'vdr'
    said = node(TOOLS / 'import.mjs', out, '--zone=+00:00', f'VDR={folder}')
    report = json.loads((out / 'import.json').read_text())
    pattern = re.compile(rb'[$!][A-Z0-9]*?(' + b'|'.join(t.encode() for t in report['types']) + rb'),')
    ids = {f['name']: f['id'] for s in report['sources'] for f in s['files']}
    kept, lines, last, back, types = {}, 0, None, [], Counter()
    for path in files:
        at = 0
        for number, raw in enumerate(path.read_bytes().split(b'\n'), 1):
            m = VDR.fullmatch(raw.rstrip(b'\r'))
            start, at = at, at + len(raw) + 1
            if not raw:
                continue
            lines += 1
            if not m:
                raise SystemExit('A line with another layout')
            t, sentence = milliseconds(*map(int, m.groups()[:7])), m[9]
            types[sentence[1:sentence.find(b',')].decode('latin1')] += 1
            if not pattern.match(sentence):
                continue
            if last is not None and t < last:
                back.append(last - t)
                continue
            last = t
            kept.setdefault(m[1] + m[2] + m[3], []).append((t, sentence, m[8].decode(), ids[path.name], number, start))
    logs, results, whole = sorted(out.glob('*.log')), [], 0
    same('Logs', len(kept), len(logs))
    for (_, rows), log in zip(sorted(kept.items()), logs):
        mine = [f'{(ZERO + timedelta(milliseconds=t)).strftime("%Y-%m-%dT%H:%M:%S")}.{t % 1000:03d}Z VDR_{ch}: '.encode() + s for t, s, ch, *_ in rows]
        if mine != log.read_bytes().split(b'\n')[:-1]:
            raise SystemExit('The lines of a log differ')
        places = [tuple(map(int, x.split('\t')[-3:])) for x in log.with_suffix('.index.tsv').read_text().splitlines()[1:]]
        same('Places', [x[3:] for x in rows], places)
        whole += len(rows)
        results.append(look([x[:2] for x in rows], log)[1])
    aside = sum(f['setAside'].get('Time runs backwards', 0) for s in report['sources'] for f in s['files'])
    same('Lines whose time runs backwards', len(back), aside)
    digest = hashlib.sha256()
    for path in files:
        digest.update(hashlib.sha256(path.read_bytes()).digest())
    return {'files': len(files), 'sha256OfFileDigests': digest.hexdigest(), 'lines': lines, 'sentenceTypes': len(types), 'kept': whole,
            'timeRunsBackwards': aside, 'channels': len({x[2] for r in kept.values() for x in r}), 'logs': results}


def chart(path, work, event):
    data = Path(path).read_bytes()
    same('Start of the file', data[:4], b'VDR4')
    year, month, day, zero, hour = struct.unpack('>HBBBB', data[4:10])
    starts = struct.unpack('>60I', data[16:256])
    base, rows, at = milliseconds(year, month, day, hour, 0, 0, 0), [], starts[0]
    for minute, start in enumerate(starts):
        same('Start of a minute', start, at)
        end = starts[minute + 1] if minute < 59 else len(data)
        while at < end:
            ms, mark, size = struct.unpack('>HcB', data[at:at + 4])
            if mark != b'A' or ms >= 60000:
                raise SystemExit('Another record')
            rows.append((base + minute * 60000 + ms, data[at + 4:at + 4 + size].rstrip(b'\r\n')))
            at += 4 + size
    same('Order of the records', all(a[0] <= b[0] for a, b in zip(rows, rows[1:])), True)
    checked = sum(good(s) is not None for _, s in rows)
    log = work / 'chart.log'
    log.write_bytes(b''.join(f'{(ZERO + timedelta(milliseconds=t)).strftime("%Y-%m-%dT%H:%M:%S")}.{t % 1000:03d}Z CHART: '.encode() + s + b'\n' for t, s in rows))
    r, result = look(rows, log)
    moment = json.loads(node(TOOLS / 'report.mjs', '--json', f'--at={event}', log)) if event else {}
    return {'sha256': hashlib.sha256(data).hexdigest(), 'records': len(rows), 'validChecksums': checked, **result,
            'groupsOfHeadings': len(r['groups']), 'momentFound': moment.get('moment') is not None}, log


def main():
    with tempfile.TemporaryDirectory() as t:
        work = Path(t)
        a = recorder(sys.argv[1], work)
        b, _ = chart(sys.argv[2], work, sys.argv[3] if len(sys.argv) > 3 else None)
    result = {'voyageDataRecorder': a, 'chartProgram': b}
    (HERE / 'recorders-results.json').write_text(json.dumps(result, indent=1) + '\n')
    print(json.dumps(result, indent=1))


if __name__ == '__main__':
    main()
