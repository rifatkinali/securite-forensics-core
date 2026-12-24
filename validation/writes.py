"""Check the report on control commands against captures in which an attacker writes to a controller.

Usage: python3 writes.py --truth DATA | python3 writes.py DATA        (needs tshark, and node for the second form)
DATA is the unpacked folder of Data4Cyber. The first form reads the captures with Wireshark only and prints
the moments. The second form runs the tool and writes writes-results.json. The plan is in docs/ATTACK_CHECK.md.
"""
import json
import subprocess
import sys
import tempfile
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
SECOND = 10**9
WRITES = {5, 6, 15, 16, 21, 22, 23}
ATTACKER, CONTROLLER = '192.168.1.20', '192.168.1.11'
LIST = f'computer, {CONTROLLER}, commands, Energy management\n'       # from ip_device_mapping.csv of the set. The attacker is left out
WRITE, SPOOF, PRICE = 'write', 'spoof', 'price'
SETS = {'S0_benign_baseline': None, 'S1_industroyer_pv': WRITE, 'S1_industroyer_pv_alt': WRITE, 'S2_industroyer_bss': WRITE,
        'S3_arp_spoof_bss_meter_half_values': SPOOF, 'S4_arp_spoof_loads_pv_two_phase': SPOOF, 'S5_arp_spoof_loads_pv_bss_two_phase': SPOOF,
        'S6_mqtt_supply_chain_compromise': PRICE, 'S7_mqtt_supply_chain_compromise_alt': PRICE}


def nanoseconds(text):
    whole, _, part = text.partition('.')
    return int(whole) * SECOND + int((part + '000000000')[:9])


def tshark(path, keep, *fields):
    command = ['tshark', '-r', str(path), '-d', 'tcp.port==502,mbtcp', '-T', 'fields', '-E', 'separator=|', '-E', 'occurrence=a', '-E', 'aggregator=;', '-Y', keep]
    for name in fields:
        command += ['-e', name]
    result = subprocess.run(command, capture_output=True, text=True, check=True)
    return [line.split('|') for line in result.stdout.splitlines()]


def truth(path):
    """What Wireshark shows: write requests and answers, the first write of the attacker, and addresses with two network cards."""
    requests, answers, first, cards = Counter(), Counter(), None, {}
    for owner, card, number, time, source, target, port, unit, code, error, address, words in tshark(
            path, 'modbus or arp', 'arp.src.proto_ipv4', 'arp.src.hw_mac', 'frame.number', 'frame.time_epoch', 'ip.src', 'ip.dst', 'tcp.dstport', 'mbtcp.unit_id', 'modbus.func_code',
            'modbus.exception_code', 'modbus.reference_num', 'modbus.word_cnt'):
        if owner or not code:
            if owner and owner != '0.0.0.0':
                cards.setdefault(owner, {}).setdefault(card, nanoseconds(time))
            continue
        if ';' in code:
            raise RuntimeError(f'{path}: two messages in packet {number}')
        if int(code) not in WRITES:
            continue
        if port == '502':
            requests[source, target, int(unit), int(code), int(address), int(words or 1)] += 1
            if source == ATTACKER and not first:
                first = (nanoseconds(time), int(number))
        else:
            answers[target, source, int(code), 'refused' if error else 'done'] += 1
    double = {a: sorted(x.values())[1] for a, x in cards.items() if len(x) > 1}
    info = subprocess.run(['capinfos', '-T', '-r', '-M', '-S', '-c', '-a', '-e', str(path)], capture_output=True, text=True, check=True).stdout.rstrip('\n').split('\t')
    return dict(requests=requests, answers=answers, first=first, double=double, packets=int(info[1]), start=nanoseconds(info[2]), end=nanoseconds(info[3]))


def moments(name, kind, t, folder):
    """The fixed moments: (name, nanoseconds, expectation)."""
    if kind == WRITE:
        first = t['first'][0]
        return [('10 s before the first write', first - 10 * SECOND, 'quiet'), ('5 s after the first write', first + 5 * SECOND, 'attacker'),
                ('5 min after', first + 300 * SECOND, 'attacker'), ('14.5 min after', first + 870 * SECOND, 'hidden')]
    if kind == SPOOF:
        begin = min(x for a, x in t['double'].items() if a.startswith('192.168.1.'))
        return [('60 s after the second card', begin + 60 * SECOND, 'double')]
    if kind == PRICE:
        events = [line.split(',') for line in (folder / 'attack_events.csv').read_text().splitlines()[1:]]
        return [('60 s after the last false price', nanoseconds(events[-1][1]) + 60 * SECOND, 'blind')]
    begin, end = t['start'] + 620 * SECOND, t['end'] - 2 * SECOND
    return [(f'quiet {i + 1}', begin + (end - begin) * i // 23, 'quiet') for i in range(24)]


def judge(expected, m, t):
    """Compare one moment with the plan. Returns the points that were missed."""
    mine = [c for c in m['commands'] if c['client'] == ATTACKER]
    strong = [c for c in m['commands'] if c['client'] != ATTACKER and set(c['signs']) - {'range'}]
    listed = {s['address']: s for s in m['listed']}
    checks = {
        'attacker': {'reading new': m['reading'] == 'new', 'attacker marked as a new sender': bool(mine) and all('sender' in c['signs'] for c in mine),
                     'first write in the right packet': any((s['first']['packet'], int(s['first']['ns'])) == (t['first'][1], t['first'][0]) for s in m['senders'] if s['address'] == ATTACKER) if t['first'] else False,
                     'not on the list': listed.get(ATTACKER, {}).get('status') == 'unlisted', 'usual controller not marked': not strong},
        'hidden': {'first sentence names nothing new': m['reading'] == 'usual', 'attacker in the table': bool(mine), 'not on the list': listed.get(ATTACKER, {}).get('status') == 'unlisted', 'usual controller not marked': not strong},
        'quiet': {'reading usual': m['reading'] == 'usual', 'no attacker': not mine, 'usual controller not marked': not strong},
        'double': {'reading odd': m['reading'] == 'odd', 'the forged addresses named': set(m['doubles']) >= {a for a in t['double'] if a.startswith('192.168.1.')}, 'usual controller not marked': not strong},
        'blind': {'no command from the attacker': not mine, 'usual controller not marked': not strong},
    }[expected]
    return [name for name, good in checks.items() if not good]


def compare(tool, t):
    """Differences between the tool and Wireshark in the counts of the whole recording."""
    ours, answers = Counter(), Counter()
    for c in tool['commands']:
        ours[c['client'], c['server'], c['unit'], c['code'], c['address'], c['count']] += c['times']
        for state in ('done', 'refused'):
            answers[c['client'], c['server'], c['code'], state] += c[state]
    return ([f'{k}: tool {ours[k]}, Wireshark {t["requests"][k]}' for k in sorted(set(ours) | set(t['requests'])) if ours[k] != t['requests'][k]]
            + [f'{k}: tool {answers[k]}, Wireshark {t["answers"][k]}' for k in sorted(set(answers) | set(t['answers'])) if answers[k] != t['answers'][k]]
            + ([] if tool['packets'] == t['packets'] else [f'packets: tool {tool["packets"]}, Wireshark {t["packets"]}']))


def run(path, wanted, t):
    with tempfile.TemporaryDirectory() as folder:
        (Path(folder) / 'list.txt').write_text(LIST)
        command = ['node', str(HERE / 'writes.mjs'), str(path), str(Path(folder) / 'list.txt'), *[str(at) for _, at, _ in wanted]]
        tool = json.loads(subprocess.run(command, capture_output=True, text=True, check=True).stdout)
    rows = [{'moment': name, 'second': round((at - t['start']) / SECOND, 1), 'expected': expected, 'missed': judge(expected, m, t), **m}
            for (name, at, expected), m in zip(wanted, tool['moments'])]
    for row in rows:
        del row['glance']                     # sentences of the page. They hold addresses outside the laboratory
    return {'sha256': tool['sha256'], 'packets': tool['packets'], 'differences': compare(tool, t), 'notes': tool['notes'],
            'writes': [[*k, n] for k, n in sorted(t['requests'].items())], 'answers': [[*k, n] for k, n in sorted(t['answers'].items())], 'moments': rows}


def main():
    only, data = sys.argv[1] == '--truth', Path(sys.argv[-1])

    def one(item):
        name, kind = item
        path = data / name / 'network_tap.pcapng'
        t = truth(path)
        wanted = moments(name, kind, t, data / name)
        if only:
            return name, [[n, at, round((at - t['start']) / SECOND, 1), e] for n, at, e in wanted], t['first']
        return name, run(path, wanted, t), None

    with ThreadPoolExecutor(3) as pool:
        done = list(pool.map(one, SETS.items()))
    if only:
        for name, rows, first in done:
            print(name, 'first write of the attacker', first)
            for r in rows:
                print('  ', *r, sep=' | ')
        return
    out = HERE / 'writes-results.json'
    out.write_text(json.dumps({'source': 'https://doi.org/10.5281/zenodo.24105329', 'licence': 'CC BY 4.0', 'captures': {n: r for n, r, _ in done}}, indent=1) + '\n')
    for name, r, _ in done:
        missed = [f"{m['moment']}: {', '.join(m['missed'])} (reading {m['reading']})" for m in r['moments'] if m['missed']]
        print(name, '| differences to Wireshark:', len(r['differences']), '| moments as expected:', len(r['moments']) - len(missed), 'of', len(r['moments']))
        for line in r['differences'][:5] + missed:
            print('   ', line)


if __name__ == '__main__':
    main()
