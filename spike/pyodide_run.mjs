// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
// Spike: run holo_run.py inside Pyodide under node.  node pyodide_run.mjs REL_DIR PYOPIA_SRC EXTRAS_DIR DATA_DIR N STEPZ OUT.json
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
const [, , rel, src, extras, data, nStr, stepZ, outJson] = process.argv;
const { loadPyodide } = await import(path.resolve(rel, 'pyodide.mjs'));
const t0 = performance.now();
const py = await loadPyodide({ indexURL: path.resolve(rel) });
await py.loadPackage(['numpy', 'scipy', 'pandas', 'scikit-image', 'h5py', 'xarray', 'pydantic', 'tqdm', 'pillow', 'imageio']);
const tLoad = performance.now() - t0;
// pure-Python extras and the PyOPIA package, written into the virtual file system
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pyzip-'));
execFileSync('python3', ['-I', '-c', `
import sys, zipfile, os, glob
src, extras, out = sys.argv[1:4]
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for root, dirs, files in os.walk(os.path.join(src, 'pyopia')):
        dirs[:] = [d for d in dirs if d not in ('tests', '__pycache__')]
        for f in files:
            if f.endswith(('.py', '.json')):
                p = os.path.join(root, f); z.write(p, os.path.relpath(p, src))
    for wheel in glob.glob(os.path.join(extras, '*.whl')):
        with zipfile.ZipFile(wheel) as w:
            for n in w.namelist():
                if '.dist-info/' not in n and not n.endswith('/'):
                    z.writestr(n, w.read(n))
`, src, extras, path.join(tmp, 'site.zip')]);
py.FS.mkdirTree('/site');
py.FS.writeFile('/site.zip', fs.readFileSync(path.join(tmp, 'site.zip')));
fs.rmSync(tmp, { recursive: true });
py.runPython("import zipfile; zipfile.ZipFile('/site.zip').extractall('/site')");
py.FS.mkdirTree('/work/in');
const files = fs.readdirSync(data).filter((f) => f.endsWith('.pgm')).sort().slice(0, Number(nStr));
for (const f of files) py.FS.writeFile('/work/in/' + f, fs.readFileSync(path.join(data, f)));
py.FS.writeFile('/work/config-holo.toml', fs.readFileSync(new URL('./config-holo.toml', import.meta.url)));
py.FS.writeFile('/site/holo_run.py', fs.readFileSync(new URL('./holo_run.py', import.meta.url)));
const result = await py.runPythonAsync(`
import sys, json, glob, time, traceback
sys.path.insert(0, '/site')
out = {}
try:
    import holo_run
    files = sorted(glob.glob('/work/in/*.pgm'))
    t = time.perf_counter()
    r = holo_run.run(files, '/work/out', '/work/config-holo.toml', step_z=${Number(stepZ)})
    r['total_seconds'] = round(time.perf_counter() - t, 2)
    out = {k: r[k] for k in ('versions', 'rows', 'total_seconds')}
except BaseException:
    out['error'] = traceback.format_exc()
json.dumps(out, default=str)
`);
const res = JSON.parse(result);
res.load_seconds = Math.round(tLoad) / 1000;
res.wasm_heap_mb = Math.round(py._module.HEAP8.length / 1048576);
res.pyodide = py.version;
res.node_max_rss_mb = Math.round(process.resourceUsage().maxRSS / 1024);
fs.writeFileSync(outJson, JSON.stringify(res, null, 1));
if (!res.error) fs.writeFileSync(outJson.replace(/\.json$/, '-stats.nc'), py.FS.readFile('/work/out/stats-STATS.nc'));
console.log(JSON.stringify({ ...res, rows: res.rows && res.rows.map((r) => r.seconds) }));
