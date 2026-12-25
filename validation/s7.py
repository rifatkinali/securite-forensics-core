"""Check the reading of S7 messages against Wireshark.

Usage: python3 s7.py SeaCastle_suspect.pcap        (needs tshark and node)
The capture belongs to the exercise "Panic on board" of EPITA (2021), https://fic.srs.epita.fr/2021/. It is not stored here.
Also reads a synthetic capture with 3,000 messages of many kinds. Writes s7-results.json with totals only.
"""
import json
import struct
import subprocess
import sys
import tempfile
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
SHA256 = 'e8606c3b14d93ea639efaf06172021c8f144ac72b8a30ccbfc1507a172e54f46'
AREA = {0x81: 'I', 0x82: 'Q', 0x83: 'M', 0x84: 'DB'}
WIDTH = {1: 0, 2: 1, 3: 1, 4: 2, 5: 2, 6: 4, 7: 4, 8: 4}
CODES = {0x05: 'S7 write', 0x1a: 'S7 download', 0x28: 'S7 service', 0x29: 'S7 stop'}
EXTRA = {(7, 2): 'S7 clock', (1, 9): 'S7 test', (1, 12): 'S7 test'}


def tshark(path, keep, *fields):
    command = ['tshark', '-r', str(path), '-T', 'fields', '-E', 'separator=|', '-E', 'occurrence=a', '-E', 'aggregator=;', '-Y', keep]
    for name in fields:
        command += ['-e', name]
    out = subprocess.run(command, capture_output=True, text=True, check=True).stdout
    return [[x.split(';') if x else [] for x in line.split('|')] for line in out.splitlines()]


def tool(path, *moments):
    return json.loads(subprocess.run(['node', str(HERE / 's7.mjs'), str(path), *map(str, moments)], capture_output=True, text=True, check=True).stdout)


def name(area, db, kind, address):
    letter = {0: 'X', 1: 'B', 2: 'W', 4: 'D'}[WIDTH[kind]]
    byte, bit = address >> 3, f'.{address & 7}' if not WIDTH[kind] else ''
    if AREA[area] == 'DB':
        return f'DB{db}.DB{letter}{byte}{bit}'
    return f'{AREA[area]}{letter if WIDTH[kind] else ""}{byte}{bit}'


def value(kind, count, raw):
    data = bytes.fromhex(raw.replace(':', ''))
    if kind == 1:
        return [data[0] & 1]
    form = {2: 'B', 3: 'B', 4: 'H', 5: 'h', 6: 'I', 7: 'i', 8: 'f'}[kind]
    return list(struct.unpack(f'>{count}{form}', data))


def synthetic():
    """Every written value, its place and its answer, read by both programs."""
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / 'made.pcap'
        subprocess.run(['node', str(HERE / 's7.mjs'), '--make', str(path)], check=True)
        ours, theirs, answers = tool(path), [], Counter()
        rows = tshark(path, 's7comm', 'frame.number', 's7comm.header.rosctr', 's7comm.param.func', 's7comm.param.userdata.type', 's7comm.param.userdata.funcgroup', 's7comm.param.userdata.subfunc', 's7comm.header.errcls',
                      's7comm.data.returncode', 's7comm.param.item.area', 's7comm.param.item.db', 's7comm.param.item.transp_size', 's7comm.param.item.length', 's7comm.param.item.address', 's7comm.resp.data')
        total, malformed = Counter(), len(tshark(path, '_ws.malformed', 'frame.number'))
        pending = None
        for number, kind, fn, way, group, sub, error, codes, area, db, size, count, address, data in rows:
            kind = int(kind[0])
            fn = int(fn[0], 0) if fn else None
            if kind == 1:
                pending = CODES.get(fn)
                if pending:
                    n = len(area) if fn == 5 else 1
                    total[pending] += n
                if fn == 5:
                    dbs = iter(db)
                    for a, t, c, at, raw in zip(area, size, count, address, data, strict=True):
                        a = int(a, 0)
                        block = int(next(dbs)) if db and (a == 0x84 or len(db) == len(area)) else 0
                        theirs.append((int(number[0]), name(a, block, int(t, 0), int(at, 0)), tuple(value(int(t, 0), int(c), raw))))
            elif kind == 7 and int(way[0]) == 1:
                pending = EXTRA.get((int(group[0]), int(sub[0])))
                if pending:
                    total[pending] += 1
            elif pending:
                refused = int(error[0], 0) != 0 if error else False
                if pending == 'S7 write' and not refused:
                    for c in codes:
                        answers[pending, 'done' if int(c, 0) == 0xff else 'refused'] += 1
                else:
                    answers[pending, 'refused' if refused else 'done'] += 1
        written = [(packet, c['name'], tuple(v)) for c in ours['commands'] if c['code'] == 'S7 write' for packet, v in c['runs']]
        # A place that is written twice with the same value is one run in the tool, so compare the first message of each.
        seen, short = {}, []
        for packet, place, v in theirs:
            if seen.get(place) != v:
                short.append((packet, place, v))
            seen[place] = v
        near = sum(1 for a, b in zip(sorted(written), sorted(short)) if a[:2] == b[:2] and all(abs(x - y) <= 1e-6 * abs(y) if isinstance(y, float) else x == y for x, y in zip(a[2], b[2], strict=True)))
        mine, said = Counter(), Counter()
        for c in ours['commands']:
            mine[c['code']] += c['times']
            for state in ('done', 'refused'):
                said[c['code'], state] += c[state]
        differences = [f'{k}: tool {mine[k]}, Wireshark {total[k]}' for k in sorted(set(mine) | set(total)) if mine[k] != total[k]]
        differences += [f'{k}: tool {said[k]}, Wireshark {answers[k]}' for k in sorted(set(+said) | set(answers)) if said[k] != answers[k]]
        if not len(written) == len(short) == near:
            differences.append(f'values: tool {len(written)}, Wireshark {len(short)}, equal {near}')
        return {'messages': len(rows), 'malformed': malformed, 'commands': dict(sorted(mine.items())), 'answers': {' '.join(k): n for k, n in sorted((+said).items())}, 'valuesCompared': len(written), 'differences': differences}


def capture(path):
    rows = tshark(path, 's7comm && !icmp', 'frame.number', 'frame.time_epoch', 'ip.src', 'ip.dst', 'tcp.stream', 'tcp.seq_raw', 's7comm.header.rosctr', 's7comm.param.func', 's7comm.param.userdata.type', 's7comm.header.errcls')
    # The capture holds many packets twice. A message counts once by its connection, sequence number and place in the packet.
    seen, asked, stops, refused = set(), Counter(), [], 0
    for number, time, source, target, stream, seq, kinds, functions, ways, errors in rows:
        functions, ways = iter(functions), iter(ways)
        for i, kind in enumerate(kinds):
            fn = int(next(functions, '0'), 0) if kind in '13' else None
            way = int(next(ways, '0'), 0) if kind == '7' else None
            key = (stream[0], source[0], seq[0], i)
            if key in seen:
                continue
            seen.add(key)
            if kind == '1' or way == 1:
                asked[source[0], target[0]] += 1
            if kind == '1' and fn in CODES:
                stops.append((int(number[0]), source[0], target[0], CODES[fn], round(float(time[0]) * 1e9)))
            if kind == '3' and fn == 0x29:
                refused += int(errors[0], 0) != 0
    first = stops[0][4]
    ours = tool(path, first - 60 * 10**9, first + 60 * 10**9)
    if ours['sha256'] != SHA256:
        raise SystemExit('This is not the expected capture.')
    mine = {(a, b): n for a, b, n in ours['contacts']}
    differences = [f'{k}: tool {mine.get(k)}, Wireshark {asked.get(k)}' for k in sorted(set(mine) | set(asked)) if mine.get(k) != asked.get(k)]
    if (sum(c['times'] for c in ours['commands']), sum(c['refused'] for c in ours['commands'])) != (len(stops), refused):
        differences.append('commands')
    if sorted(c['packet'] for c in ours['commands']) != sorted({s[2]: s[0] for s in reversed(stops)}.values()):
        differences.append('packets of the commands')
    before, after = ours['moments']
    return {'sha256': ours['sha256'], 'packets': ours['packets'], 'questions': sum(asked.values()), 'pairs': len(asked), 'commands': dict(Counter(s[3] for s in stops)), 'refused': refused, 'devices': len({s[2] for s in stops}),
            'minuteBefore': {'reading': before['reading'], 'commands': len(before['commands'])},
            'minuteAfter': {'reading': after['reading'], 'commands': sum(c['times'] for c in after['commands']), 'markedAsNewSender': all('sender' in c['signs'] for c in after['commands'])}, 'notes': ours['notes'], 'differences': differences}


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    result = {'wireshark': subprocess.run(['tshark', '-v'], capture_output=True, text=True, check=True).stdout.split('(Git')[0].strip(), 'synthetic': synthetic(), 'exercise': capture(sys.argv[1])}
    (HERE / 's7-results.json').write_text(json.dumps(result, indent=1) + '\n')
    print(json.dumps(result, indent=1))
    sys.exit(bool(result['synthetic']['differences'] or result['exercise']['differences']))
