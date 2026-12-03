# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
"""Check a built site against the pins and pack it as a release zip with a checksum file.
Usage: package_release.py --version X.Y.Z [--dist DIR] [--out DIR]
The zip holds the contents of dist/ at its root, with LICENSE and THIRD_PARTY_LICENSES.md beside index.html. Packing is repeatable:
the same dist gives the same bytes."""
import argparse
import hashlib
import json
import os
import re
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VERSION = re.compile(r'^\d+\.\d+\.\d+$')
LICENCE_FILES = ('LICENSE', 'THIRD_PARTY_LICENSES.md')
MAX_UNPACKED_MB = 80                    # dist is about 52 MB with Pyodide 314.0.7 and pyopia-nst 2.20.0.2
FIXED_TIME = (2026, 1, 1, 0, 0, 0)      # so the zip does not depend on when it was made


def version_problems(info, pins, version):
    """Where the built site's version.json disagrees with the release version or with the pins in tools/bundle.json."""
    engine = pins['engine']
    expect = {'pyopia_web': version, 'pyodide': pins['pyodide']['version'], 'pyopia': engine['version'],
              'pyopia_distribution': engine['distribution'], 'pyopia_wheel_sha256': engine['sha256']}
    problems = [f"version.json has {k} {info.get(k)!r}, expected {v!r}" for k, v in expect.items() if info.get(k) != v]
    for name, pin in pins['wheels'].items():
        if info.get('packages', {}).get(name) != pin['version']:
            problems.append(f"version.json has {name} {info.get('packages', {}).get(name)!r}, expected {pin['version']!r}")
    return problems


def site_files(dist):
    """(name in the zip, path) for every file of the built site, and what is wrong with any of them."""
    found, problems = [], []
    for folder, dirs, names in os.walk(dist):
        dirs.sort()
        for name in sorted(names):
            path = os.path.join(folder, name)
            rel = os.path.relpath(path, dist).replace(os.sep, '/')
            if os.path.islink(path):
                problems.append(f"{rel} is a symbolic link")
            elif '.git' in rel.split('/') or rel.endswith('.map'):
                problems.append(f"{rel} is not part of a release")
            else:
                found.append((rel, path))
    return found, problems


def pack(dist, out, version, max_mb=MAX_UNPACKED_MB):
    """Write pyopia-web-<version>.zip and SHA256SUMS to `out`. Returns (zip path, problems); there is no zip when there are problems."""
    if not VERSION.match(version):
        return None, [f"the version {version!r} is not X.Y.Z"]
    pins = json.load(open(os.path.join(ROOT, 'tools', 'bundle.json')))
    try:
        info = json.load(open(os.path.join(dist, 'version.json')))
    except (OSError, ValueError) as e:
        return None, [f"cannot read version.json in {dist}: {e}"]
    problems = version_problems(info, pins, version)
    files, more = site_files(dist)
    problems += more
    names = {rel for rel, _ in files}
    for name in LICENCE_FILES:
        if name in names:
            problems.append(f"{name} is already in the built site")
        files.append((name, os.path.join(ROOT, name)))
    problems += [f"{name} is missing" for name, path in files if not os.path.isfile(path)]
    if 'index.html' not in names:
        problems.append("index.html is missing from the built site")
    if not problems:
        total = sum(os.path.getsize(path) for _, path in files)
        if total > max_mb * 1024 ** 2:
            problems.append(f"the files add up to {total / 1024 ** 2:.0f} MB, over the {max_mb} MB limit")
    if problems:
        return None, problems
    os.makedirs(out, exist_ok=True)
    name = f"pyopia-web-{version}.zip"
    target = os.path.join(out, name)
    with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for rel, path in sorted(files):
            member = zipfile.ZipInfo(rel, FIXED_TIME)
            member.compress_type = zipfile.ZIP_DEFLATED
            member.external_attr = 0o644 << 16
            with open(path, 'rb') as src, z.open(member, 'w') as dst:
                while chunk := src.read(1 << 20):
                    dst.write(chunk)
    digest = hashlib.sha256()
    with open(target, 'rb') as f:
        while chunk := f.read(1 << 20):
            digest.update(chunk)
    with open(os.path.join(out, 'SHA256SUMS'), 'w', encoding='utf-8') as f:
        f.write(f"{digest.hexdigest()}  {name}\n")
    with zipfile.ZipFile(target) as z:
        bad = z.testzip()
    return target, ([f"{bad} is damaged in the zip"] if bad else [])


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--version', required=True, help='the release version without the v, as X.Y.Z')
    ap.add_argument('--dist', default=os.path.join(ROOT, 'dist'))
    ap.add_argument('--out', default=os.path.join(ROOT, 'release'))
    args = ap.parse_args(argv)
    target, problems = pack(args.dist, args.out, args.version)
    for p in problems:
        print('release:', p, file=sys.stderr)
    if problems:
        return 1
    print(f"packed {target} ({os.path.getsize(target) / 1024 ** 2:.1f} MB)")
    return 0


if __name__ == '__main__':
    sys.exit(main())
