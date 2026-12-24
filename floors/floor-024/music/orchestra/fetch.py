"""Downloads the orchestral recordings that render.py plays, from two public CC0 1.0 libraries by Versilian Studios.

    python fetch.py <sample folder>

samples.json pins the commit and lists every file with its git blob id, so a changed or damaged file is refused.
The recordings themselves are not kept in this repository."""
import hashlib
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import quote
from urllib.request import urlopen

LIST = json.loads((Path(__file__).parent / 'samples.json').read_text(encoding='utf8'))


def blob_id(data):
    return hashlib.sha1(b'blob %d\0' % len(data) + data).hexdigest()


def fetch(job):
    url, target, wanted = job
    if target.exists() and blob_id(target.read_bytes()) == wanted:
        return 0
    for attempt in range(4):
        try:
            data = urlopen(url, timeout=120).read()
            break
        except OSError:
            if attempt == 3:
                raise
    if blob_id(data) != wanted:
        raise SystemExit(f'{url}: not the file that samples.json lists')
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(data)
    return len(data)


def main(folder):
    jobs = [(f"https://raw.githubusercontent.com/{lib['repository']}/{lib['commit']}/{quote(path)}", Path(folder) / name / path, blob)
            for name, lib in LIST['libraries'].items() for path, blob in lib['files'].items()]
    with ThreadPoolExecutor(12) as pool:
        got = list(pool.map(fetch, jobs))
    print(f'{len(jobs)} files, {sum(1 for n in got if n)} downloaded, {sum(got) / 1e6:.0f} MB')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    main(sys.argv[1])
