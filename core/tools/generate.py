"""Build five synthetic inputs in memory. No captures, casebook or network required."""
import argparse
from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path
import struct

ROOT = Path(__file__).resolve().parents[1]


def nmea(body):
    check = 0
    for b in body.encode('ascii'):
        check ^= b
    return f'${body}*{check:02X}'


def timestamp(t):
    return t.isoformat(timespec='milliseconds') + 'Z'


def paired_log():
    start = datetime(2026, 1, 1, 12)
    rows = []

    def emit(ms, source, body):
        t = timestamp(start + timedelta(milliseconds=ms))
        rows.append((ms, f'{t} {source}: {nmea(body)}'))

    for i in range(32):
        ms = 1000*i + (12000 if i >= 16 else 0)
        heading = (352 + i*0.6) % 360
        delta = (0.2, 0.5, 0.6, 0.8, 0.6, 0.4, 0.4, 0.1)[i % 8]
        if 10 <= i < 18:
            delta += 20
        delay = 750 if i == 23 else 70 + (i*41) % 290
        emit(ms, 'Heading-A COM1', f'HEHDT,{heading:.1f},T')
        emit(ms + delay, 'Heading-B COM2', f'HEHDT,{(heading+delta)%360:.1f},T')
        if i < 6:
            fields = f',1200{i:02}.00,A,4000.00{i},N,02900.001,E,0.0,,010126,,,A,S'
            emit(ms + 10, 'GNSS-A COM3', 'GPRMC' + fields)
            emit(ms + 122, 'GNSS-B COM4', 'GNRMC' + fields)
    emit(6100, 'GNSS-B COM4', 'GNRMC,120006.00,V,4000.006,N,02900.001,E,0.0,,010126,,,A,S')
    emit(7100, 'GNSS-B COM4', 'GNRMC,120007.00,A,4000.007,N,02900.001,E,0.0,,010126,,,S,S')
    return ''.join(line+'\r\n' for _, line in sorted(rows)).encode('ascii')


def steering_log():
    origin = datetime(2030, 2, 3, 9)
    values = [(0, 0)] * 3
    previous = 0
    targets = [15, 0]*4 + [15, -10]
    for j, (target, duration) in enumerate(zip(targets, [5,6,10,5,2,6,6,5,6,9], strict=True)):
        for k in range(14):
            feedback = previous + (target-previous)*min(k/duration, 1)
            if j == 6:
                feedback = previous + (target-previous)*min(k/7, 0.45)
            if j == 7:
                feedback = previous + (6.75*(1-min(k/duration, 1))-previous)
            values.append((target, feedback))
        previous = target
    lines = []
    for i, (angle, feedback) in enumerate(values):
        side = 'L' if angle < 0 else 'R'
        order = f'AGHTD,V,{abs(angle):.1f},{side},M,N,35.0,10.0,,,45.0,,,T,A,A,,45.0'
        for ms, body in [(100,order),(110,f'AGRSA,{feedback:.1f},A,,V')]:
            t = timestamp(origin + timedelta(seconds=i, milliseconds=ms))
            lines.append(f'{t} {nmea(body)}\r\n')
    return ''.join(lines).encode('ascii')


def row(i,offset):
    x=29*60+1+i*6/1399+offset/1399
    s=f'GPRMC,0314{i:02},A,4100.00000,N,029{x-1740:08.5f},E,11.66,090.0,181226,,,A'
    c=0
    for b in s.encode(): c^=b
    return f'${s}*{c:02X}'

def sentence(s):
    c=0
    for b in s[1:].encode(): c^=b
    return f'{s}*{c:02X}'
def ais(i,own):
    # Fictional Class A type 1 report. No radio transmission.
    payload=0
    for value,width in [(1,6),(0,2),(123456789 if own else 987654321,30),(0,4),(0,8),(117 if own else 90,10),(1,1),(round((29+(1+6*i/1399)/60)*600000),28),(24600000 if own else 24606000,27),(900,12),(90,9),(i,6),(0,25)]:
        payload=(payload<<width)|value
    vals=[(payload>>n)&63 for n in range(162,-1,-6)]
    body=''.join(chr(v+48+(8 if v>39 else 0)) for v in vals)
    return sentence(('!AIVDO' if own else '!AIVDM')+',1,1,,A,'+body+',0')

def streams():
    groups = []
    control = []
    for i in range(51):
        rmc = row(i, 420 if i >= 24 else 0)
        control.append(row(i, 0).encode('ascii'))
        out = [rmc]
        out.extend(sentence(t) for t in ['$HEHDT,090.0,T','$TIROT,0.0,A','$IIRSA,1.2,A,,V','$VWVHW,090.0,T,,M,11.4,N,21.1,K',f'$GPGGA,0314{i:02},4100.00000,N,{rmc.split(",")[5]},E,1,10,0.9,5.0,M,0.0,M,,'])
        if i % 3 == 0:
            out.extend([ais(i, True), ais(i, False)])
        groups.append([s.encode('ascii') for s in out])
    return groups, control


def checksum(b):
    if len(b)%2: b+=b'\0'
    n=sum(x for x, in struct.iter_unpack('!H',b))
    while n>>16: n=(n>>16)+(n&65535)
    return (~n)&65535

def packet(host,data):
    addr=bytes([192,0,2,host,192,0,2,99])
    size=len(data)+8
    udp=struct.pack('!HHH',5010,10110,size)
    pseudo=addr+struct.pack('!BBH',0,17,size)
    check=checksum(pseudo+udp+b'\0\0'+data) or 65535
    ip=struct.pack('!BBHHHBB',69,0,20+size,0,0,64,17)
    ethernet=bytes.fromhex('0200000000990200000000'+str(host)+'0800')
    return ethernet+ip+struct.pack('!H',checksum(ip+b'\0\0'+addr))+addr+udp+struct.pack('!H',check)+data

def pcap():
    start=int(datetime(2026,12,18,3,14,tzinfo=timezone.utc).timestamp())
    groups,control=streams()
    if len(groups)!=51: raise ValueError('Unexpected number of groups')
    out=bytearray(struct.pack('<IHHIIII',0xa1b2c3d4,2,4,0,0,1500,1))
    for i,(lines,ref) in enumerate(zip(groups,control,strict=True)):
        for host,us,body in [(10,125000,lines),(20,180000,[ref])]:
            frame=packet(host,b'\r\n'.join(body)+b'\r\n')
            out+=struct.pack('<IIII',start+i,us,len(frame),len(frame))+frame
    return bytes(out)

def wiring(v):
    def labels(pairs): return [dict(id=i,label=l) for i,l in pairs]
    routes=[('HEHDT','Heading-A',1,'GYRO-A','ECDIS-1'),
            ('GPRMC','GNSS-A',3,'GNSS-1','ECDIS-1'),
            ('HEHDT','Heading-B',2,'GYRO-B','RADAR-1'),
            ('GNRMC','GNSS-B',4,'GNSS-1','VDR-1')]
    obj=dict(schema=f'SECURITE-SM1/{v}',vessel='LAB-01',revision=str(v),
             validFrom='2026-01-01T12:00:00Z',validUntil='2026-01-01T12:01:00Z',
             basis='Synthetic wiring plan for example-mc1.txt only' if v==1 else 'Synthetic bridge wiring · LAB-01 · plan 2',
             devices=labels([('GYRO-A','Port gyro'),('GYRO-B','Starboard gyro'),('GNSS-1','Position receiver')]),
             multiplexers=labels([('MUX-1','Navigation multiplexer')]),rules=[])
    for i,(header,name,port,device,receiver) in enumerate(routes,1):
        mux='MUX-1' if device=='GNSS-1' or (v==2 and i==1) else None
        r=dict(id=f'R{i}',header=header,layout='ISO Z + port',origin=dict(object=name,port=f'COM{port}'),device=device,multiplexer=mux)
        if v==2:r['receiver']=receiver
        obj['rules'].append(r)
    if v==2:obj['receivers']=labels([('ECDIS-1','Chart display'),('VDR-1','Voyage recorder'),('RADAR-1','Radar display')])
    return (json.dumps(obj,ensure_ascii=False,indent=2)+'\n').encode()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, help='New folder outside the candidate for byte-exact regeneration')
    out = parser.parse_args().output
    if out and out.resolve().is_relative_to(ROOT):
        parser.error('Keep generated copies outside the candidate')
    outputs = {'example-mc1.txt': paired_log(), 'observer-fast.txt': steering_log(),
               'case-003.pcap': pcap(), 'example-sm1.json': wiring(1), 'example-sm2.json': wiring(2)}
    pins = {row[66:]: row[:64] for row in (ROOT/'SHA256SUMS').read_text().splitlines()}
    for name, data in outputs.items():
        digest = hashlib.sha256(data).hexdigest()
        key = 'tests/fixtures/' + name
        if digest != pins[key]:
            raise ValueError('Generator differs from pin for ' + name)
        if not out and (ROOT/key).read_bytes() != data:
            raise ValueError('Stored bytes differ for ' + name)
        print(digest, name)
    if out:
        out.mkdir()
        for name, data in outputs.items():
            with (out/name).open('xb') as handle:
                handle.write(data)


if __name__ == '__main__':
    main()
