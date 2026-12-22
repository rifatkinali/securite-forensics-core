"""Download the recordings listed in sources.json and check every file.

Usage: python3 fetch.py WORK
WORK must lie outside the repository. Finished files are kept on a second run.
"""
import hashlib
import json
import re
import subprocess
import sys
import tarfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent


def outside(path):
    work = Path(path).resolve()
    if work == HERE.parent or HERE.parent in work.parents:
        sys.exit('Choose a WORK directory outside the repository.')
    return work


def curl(url, target):
    part = target.with_name(target.name + '.part')
    for attempt in range(4):
        done = subprocess.run(['curl', '-sfL', '--compressed', '-m', '600', '-o', part, url])
        if done.returncode == 0:
            part.replace(target)
            return
        time.sleep(2 ** attempt)
    raise RuntimeError('Download failed: ' + url)


def digest(path, name):
    with path.open('rb') as f:
        return hashlib.file_digest(f, name).hexdigest()


def manifest(path, expected):
    if digest(path, 'sha256') != expected:
        raise RuntimeError('Manifest differs from sources.json: ' + str(path))
    rows = [line.split(None, 1) for line in path.read_text().splitlines()]
    for _, name in rows:
        if not re.fullmatch(r'data/[\w.:-]+', name):
            raise RuntimeError('Unexpected file name: ' + name)
    return rows


def fetch(source, work):
    folder = work / 'raw' / str(source['id'])
    (folder / 'data').mkdir(parents=True, exist_ok=True)
    listing, url = folder / 'manifest-md5.txt', source['url']
    if url.endswith('/'):
        curl(url + 'manifest-md5.txt', listing)
        rows = manifest(listing, source['manifestSha256'])
        for md5, name in rows:
            if not (folder / name).exists() or digest(folder / name, 'md5') != md5:
                curl(url + name, folder / name)
    else:
        archive = folder / 'archive.tar.gz'
        if not archive.exists():
            curl(url, archive)
        with tarfile.open(archive) as tar:
            members = {m.name.split(f"/{source['id']}/", 1)[-1]: m for m in tar if m.isfile()}
            listing.write_bytes(tar.extractfile(members['manifest-md5.txt']).read())
            rows = manifest(listing, source['manifestSha256'])
            for _, name in rows:
                with tar.extractfile(members[name]) as src, (folder / name).open('wb') as out:
                    while block := src.read(1 << 20):
                        out.write(block)
    bad = [name for md5, name in rows if digest(folder / name, 'md5') != md5]
    if bad or len(rows) != source['files']:
        raise RuntimeError(f"Fileset {source['id']}: {len(rows)} files, mismatches {bad[:5]}")
    return f"{source['id']} {source['cruise']} {source['device']}: {len(rows)} files verified"


if __name__ == '__main__':
    work = outside(sys.argv[1])
    sources = json.loads((HERE / 'sources.json').read_text())
    with ThreadPoolExecutor(6) as pool:
        for line in pool.map(lambda s: fetch(s, work), sources['filesets']):
            print(line, flush=True)
