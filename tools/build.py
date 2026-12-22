# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
"""Build the deployable site into dist/: the page, and the Python engine (Pyodide, its packages and PyOPIA) served from the same folder.

    python tools/build.py [--version TEXT] [--pyodide-dir DIR] [--cache DIR] [--out DIR]

Every input is pinned in tools/bundle.json with its SHA-256: the Pyodide release archive, the PyOPIA engine wheel (a GitHub release) and the
pure-Python wheels from PyPI.
Nothing it produces is committed. `--pyodide-dir` reuses an unpacked Pyodide release instead of downloading the archive."""
import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# the files of a Pyodide release the page needs besides the packages (the .mjs files are the loader, run in the worker)
RUNTIME = ['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip']
STAMPED = re.compile(r'((?:src|href)="(?:style\.css|schema\.js|profiles\.js|analysis\.js|embed\.js|theme\.js))"')


def norm(name):
    return name.lower().replace('_', '-')


def sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def fetch(url, dest, expected):
    """Download `url` to `dest` unless a copy with the expected SHA-256 is already there, and refuse anything that does not match."""
    if not (os.path.exists(dest) and sha256(dest) == expected):
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        with urllib.request.urlopen(url) as r, open(dest, 'wb') as fh:       # https only: the URLs are fixed in bundle.json
            shutil.copyfileobj(r, fh)
    if sha256(dest) != expected:
        raise SystemExit(f"{dest}: SHA-256 does not match the value pinned in tools/bundle.json")
    return dest


def unpack_pyodide(archive, into):
    with tarfile.open(archive, 'r:bz2') as t:
        t.extractall(into, filter='data')
    return os.path.join(into, 'pyodide')


def pypi_wheels(wheels, into):
    """Download the pinned pure-Python wheels, without their dependencies, and check each against its pinned SHA-256."""
    out = {}
    for name, pin in wheels.items():
        subprocess.run([sys.executable, '-m', 'pip', 'download', '-q', '--no-deps', '--only-binary=:all:', '--ignore-requires-python',
                        f"{name}=={pin['version']}", '-d', into], check=True)
    for fn in os.listdir(into):
        name = norm(fn.split('-')[0])
        if name in wheels:
            if sha256(os.path.join(into, fn)) != wheels[name]['sha256']:
                raise SystemExit(f"{fn}: SHA-256 does not match the value pinned in tools/bundle.json")
            out[name] = os.path.join(into, fn)
    missing = set(wheels) - set(out)
    if missing:
        raise SystemExit(f"no wheel downloaded for: {', '.join(sorted(missing))}")
    return out


def trim_lock(lock, wanted, leave_out):
    """The Pyodide lock file cut down to `wanted` packages and what they need, minus `leave_out`. Returns (lock, package names)."""
    packages, keep = lock['packages'], {}

    def add(name):
        name = norm(name)
        if name in keep or name in leave_out:
            return
        if name not in packages:
            raise SystemExit(f"{name} is not in the Pyodide lock file")
        keep[name] = packages[name]
        for dep in packages[name].get('depends', []):
            add(dep)
    for name in wanted:
        add(name)
    trimmed = {n: {**p, 'depends': [d for d in p.get('depends', []) if norm(d) not in leave_out]} for n, p in keep.items()}
    return {'info': lock['info'], 'packages': trimmed}, sorted(trimmed)


def zip_tree(out_path, files):
    """Write (archive name, bytes) pairs to a zip file, in a fixed order with fixed times so the same inputs give the same file."""
    with zipfile.ZipFile(out_path, 'w', zipfile.ZIP_DEFLATED) as z:
        for name, data in sorted(files):
            z.writestr(zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0)), data, zipfile.ZIP_DEFLATED)


def wheel_files(path, skip=lambda name: False):
    with zipfile.ZipFile(path) as z:
        return [(n, z.read(n)) for n in z.namelist() if not n.endswith('/') and not skip(n)]


def stamp_html(html, version):
    """Give the page's own scripts and stylesheet a version in their address, so a new build is never hidden by a cached copy."""
    return STAMPED.sub(lambda m: f'{m.group(1)}?v={version}"', html)


def licence_gaps(notice_text, versions):
    """Where THIRD_PARTY_LICENSES.md and the build disagree: (packages the build has that it lacks, packages it lists that the build lacks)."""
    listed = set(re.findall(r'^\| ([a-z0-9][a-z0-9.-]*) \| (\S+) \|', notice_text, re.M))
    built = set(versions.items())
    return sorted(f"{n} {v}" for n, v in built - listed), sorted(f"{n} {v}" for n, v in listed - built)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--version', default=None, help="the build's version text (default: the git commit)")
    ap.add_argument('--pyodide-dir', default=None, help='an unpacked Pyodide release to use instead of downloading it')
    ap.add_argument('--cache', default=os.path.join(os.path.expanduser('~'), '.cache', 'pyopia-web'))
    ap.add_argument('--out', default=os.path.join(ROOT, 'dist'))
    args = ap.parse_args()
    cfg = json.load(open(os.path.join(ROOT, 'tools', 'bundle.json')))
    version = args.version or subprocess.run(['git', 'describe', '--always', '--dirty'], cwd=ROOT, capture_output=True, text=True).stdout.strip() or 'dev'
    work = tempfile.mkdtemp(prefix='pyopia-web-build-')
    try:
        pin = cfg['pyodide']
        rel = args.pyodide_dir or unpack_pyodide(fetch(pin['url'], os.path.join(args.cache, f"pyodide-{pin['version']}.tar.bz2"), pin['sha256']), work)
        eng = cfg['engine']
        engine_wheel = fetch(eng['url'], os.path.join(args.cache, os.path.basename(eng['url'])), eng['sha256'])
        wheels = pypi_wheels(cfg['wheels'], os.path.join(work, 'wheels'))
        lock, names = trim_lock(json.load(open(os.path.join(rel, 'pyodide-lock.json'))), cfg['packages'], set(cfg['leave_out']))

        shutil.rmtree(args.out, ignore_errors=True)
        shutil.copytree(os.path.join(ROOT, 'site'), args.out)
        index = os.path.join(args.out, 'index.html')
        with open(index, encoding='utf-8') as fh:
            html = fh.read()
        with open(index, 'w', encoding='utf-8') as fh:
            fh.write(stamp_html(html, version))
        engine = os.path.join(args.out, 'pyodide')
        os.makedirs(engine)
        for fn in RUNTIME:
            shutil.copy(os.path.join(rel, fn), engine)
        for name in names:
            shutil.copy(os.path.join(rel, lock['packages'][name]['file_name']), engine)
        json.dump(lock, open(os.path.join(engine, 'pyodide-lock.json'), 'w'))

        source = f"{eng['distribution']} {eng['version']} wheel, SHA-256 {eng['sha256'][:12]}"
        zip_tree(os.path.join(engine, 'pyopia.zip'),
                 [(n, d) for n, d in wheel_files(engine_wheel, lambda n: n.startswith('pyopia/tests/'))]
                 + [(fn, open(os.path.join(ROOT, 'pysrc', fn), 'rb').read()) for fn in sorted(os.listdir(os.path.join(ROOT, 'pysrc'))) if fn.endswith('.py')]
                 + [('build_info.json', json.dumps({'source': source, 'distribution': eng['distribution'], 'wheel_sha256': eng['sha256']}).encode())])
        zip_tree(os.path.join(engine, 'extras.zip'), [f for n in ('toml', 'h5netcdf', 'tifffile') for f in wheel_files(wheels[n])])
        sizes = {fn: os.path.getsize(os.path.join(engine, fn)) for fn in sorted(os.listdir(engine)) if fn != 'files.json'}
        json.dump(sizes, open(os.path.join(engine, 'files.json'), 'w'))

        versions = {n: lock['packages'][n]['version'] for n in names} | {n: cfg['wheels'][n]['version'] for n in cfg['wheels']}
        json.dump({'pyopia_web': version, 'pyodide': pin['version'], 'python': lock['info']['python'], 'pyopia': eng['version'],
                   'pyopia_distribution': eng['distribution'], 'pyopia_wheel_sha256': eng['sha256'], 'pyopia_source': source, 'packages': versions},
                  open(os.path.join(args.out, 'version.json'), 'w'), indent=1)
        notice = open(os.path.join(ROOT, 'THIRD_PARTY_LICENSES.md'), encoding='utf-8').read()
        missing, stale = licence_gaps(notice, versions)
        mb = sum(sizes.values()) / 1e6
        print(f"built {args.out}: version {version}, Pyodide {pin['version']}, {len(names)} Pyodide packages, engine {mb:.1f} MB")
        if missing or stale:
            raise SystemExit("THIRD_PARTY_LICENSES.md is out of date. "
                             f"Missing: {', '.join(missing) or 'none'}. Not in the build: {', '.join(stale) or 'none'}.")
    finally:
        shutil.rmtree(work, ignore_errors=True)


if __name__ == '__main__':
    main()
