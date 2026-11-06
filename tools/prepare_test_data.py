# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
"""Prepare the inputs and the expected results for the browser tests in tests/browser.

    python tools/prepare_test_data.py OUTDIR [--sample-zip PATH]

PyOPIA's sample holograms are downloaded (checked against a pinned SHA-256) unless --sample-zip is given. OUTDIR then holds:
  frames/      the first 12 sample holograms, unchanged
  variants/    copies in other formats and zips: D<time> names as TIFF, PNG and PGM; a zip with junk entries, a folder and reversed
               order; a file with no recording time; a zip over 250 MB
  golden/      the results a native Python run gives for each test, with the same package versions as the page's engine
  manifest.json  the settings used and the file lists
Run it with Python 3.14 and the packages in requirements-golden.txt, so the golden results come from the engine's own versions.
Nothing it writes is committed."""
import argparse
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.request
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'pysrc'))
SAMPLE_URL = 'https://github.com/SINTEF/pyopia/releases/download/sample-data_v2.0.0/holo_test_data_01.zip'
SAMPLE_SHA256 = 'a9d034ad2ff7e3fd973a3769b39dd6a76bfb0fa6b6df48f817e32336df3e6a6c'
SAMPLE_BYTES = 47923332
BIG_FRAMES = 140                       # of about 1.9 MB each, stored without compression: over 250 MB
# settings the tests change from the page's defaults; a larger depth step keeps the runs short
OVERRIDES = {'depth.step_z': 10, 'output.autosave_every': 2}
SCENARIOS = {                           # name -> (how many files, background mode, window)
    'sample12': (12, 'accurate', 5),
    'all4': (4, 'all', 5),
    'variants': (6, 'pass', 1),
}


def natural(name):
    return [int(t) if t.isdigit() else t for t in re.split(r'(\d+)', name)]


def sample_zip(path, cache):
    if not path:
        path = os.path.join(cache, 'holo_test_data_01.zip')
        if not os.path.exists(path):
            os.makedirs(cache, exist_ok=True)
            with urllib.request.urlopen(SAMPLE_URL) as r, open(path, 'wb') as fh:
                shutil.copyfileobj(r, fh)
    digest = hashlib.sha256(open(path, 'rb').read()).hexdigest()
    if digest != SAMPLE_SHA256:
        raise SystemExit(f"{path}: SHA-256 {digest} is not the pinned {SAMPLE_SHA256}")
    return path


def page_defaults():
    """The page's settings and their defaults, read from site/schema.js so there is one list."""
    out = subprocess.run(['node', '-e', "const s = require('./site/schema.js'); console.log(JSON.stringify(s.fields.map((f) => [f.key, f.def])))"],
                         cwd=ROOT, capture_output=True, text=True, check=True).stdout
    return dict(json.loads(out))


def nested(flat):
    out = {}
    for key, value in flat.items():
        group, name = key.split('.')
        out.setdefault(group, {})[name] = value
    out['profile'] = None
    return out


def run_native(frames, flat_settings, outdir, work):
    import pyopia_web
    shutil.rmtree(work, ignore_errors=True)
    analysis = pyopia_web.Analysis(nested(flat_settings), work)
    if analysis.bg_all:                 # as the page does: the background is made from every file before any is analysed
        for name, data in frames:
            analysis.bg_add(data, name)
        analysis.bg_done()
    for name, data in frames:
        analysis.run_file(name, data)
    summary, files = analysis.finish()
    os.makedirs(os.path.join(outdir, 'focused'), exist_ok=True)
    for key in ('particles.csv', 'size_distribution.csv', 'files.csv'):
        open(os.path.join(outdir, key), 'wb').write(files[key])
    for key, data in files.items():
        if key.startswith('focused/'):
            open(os.path.join(outdir, key), 'wb').write(data)
    counts = {k: summary[k] for k in ('files', 'used_for_background', 'processed', 'skipped', 'particles')}
    json.dump(counts, open(os.path.join(outdir, 'counts.json'), 'w'))


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('outdir')
    ap.add_argument('--sample-zip', default=None)
    ap.add_argument('--cache', default=os.path.join(os.path.expanduser('~'), '.cache', 'pyopia-web'))
    args = ap.parse_args()
    from PIL import Image
    out = os.path.abspath(args.outdir)
    shutil.rmtree(out, ignore_errors=True)
    for d in ('frames', 'variants', 'golden'):
        os.makedirs(os.path.join(out, d))
    with zipfile.ZipFile(sample_zip(args.sample_zip, args.cache)) as z:
        members = sorted((n for n in z.namelist() if n.lower().endswith('.pgm')), key=lambda n: natural(os.path.basename(n)))[:12]
        frames = [(os.path.basename(n), z.read(n)) for n in members]
    for name, data in frames:
        open(os.path.join(out, 'frames', name), 'wb').write(data)

    # the same six images as PGM, TIFF and PNG, named by their recording time (the TIFF and PNG carry no time of their own)
    variants = []
    for i, (_, data) in enumerate(frames[:6]):
        ext = ('pgm', 'tif', 'png')[i % 3]
        name = f'D20260105T1200{i:02d}.{ext}'
        if ext == 'pgm':
            blob = data
        else:
            buf = io.BytesIO()
            Image.open(io.BytesIO(data)).save(buf, 'TIFF' if ext == 'tif' else 'PNG')
            blob = buf.getvalue()
        open(os.path.join(out, 'variants', name), 'wb').write(blob)
        variants.append((name, blob))
    # a zip in reversed order with a folder, a text file, macOS metadata and a folder entry
    with zipfile.ZipFile(os.path.join(out, 'variants', 'junk-reversed.zip'), 'w', zipfile.ZIP_STORED) as z:
        z.writestr('run/', b'')
        z.writestr('notes.txt', b'not an image')
        for name, blob in reversed(variants):
            z.writestr('__MACOSX/run/._' + name, b'metadata')
            z.writestr('run/' + name, blob)
    # a hologram whose image has its embedded trailer cut off, and whose name carries no time
    first = frames[0][1]
    start = first.index(b'255\n') + 4
    open(os.path.join(out, 'variants', 'plain-7.pgm'), 'wb').write(first[:start + 1600 * 1200])
    # a zip over 250 MB: copies of one hologram named by time
    with zipfile.ZipFile(os.path.join(out, 'variants', 'big.zip'), 'w', zipfile.ZIP_STORED) as z:
        for i in range(BIG_FRAMES):
            z.writestr(f'D20260106T{i // 3600:02d}{i // 60 % 60:02d}{i % 60:02d}.pgm', first)

    defaults = page_defaults()
    big_bytes = os.path.getsize(os.path.join(out, 'variants', 'big.zip'))
    manifest = {'sample_sha256': SAMPLE_SHA256, 'overrides': OVERRIDES, 'frames': [n for n, _ in frames], 'variants': [n for n, _ in variants],
                'big_zip_bytes': big_bytes, 'scenarios': {}}
    inputs = {'sample12': frames, 'all4': frames, 'variants': variants}
    for name, (count, mode, window) in SCENARIOS.items():
        flat = {**defaults, **OVERRIDES, 'background.mode': mode, 'background.window': window}
        run_native(inputs[name][:count], flat, os.path.join(out, 'golden', name), os.path.join(out, 'work'))
        manifest['scenarios'][name] = {'files': count, 'mode': mode, 'window': window}
    shutil.rmtree(os.path.join(out, 'work'), ignore_errors=True)
    json.dump(manifest, open(os.path.join(out, 'manifest.json'), 'w'), indent=1)
    print(f"prepared {out}: {len(frames)} frames, {len(variants)} variants, big.zip {big_bytes / 1e6:.0f} MB, golden for {', '.join(SCENARIOS)}")


if __name__ == '__main__':
    main()
