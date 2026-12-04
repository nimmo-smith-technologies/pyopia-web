// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
// Runs PyOPIA (Python, in WebAssembly through Pyodide) for the analysis page. Started as a module worker from this folder.
//
// Messages in:  {id, type: "init"}  {id, type: "test_image", width, height}  {id, type: "begin", settings, context?, model?, resume?}  {id, type: "bgadd", name, bytes | zip}  {id, type: "bgdone"}
//               {id, type: "file", name, source, bytes | zip}  {id, type: "finish"}  {id, type: "image", index, enhance}  {id, type: "montage", size, count, enhance, layout, relScale}  {id, type: "run", n}
// Messages out: {type: "log", text}  and  {id, ok: true, ...} or {id, ok: false, error}

const BASE = new URL("./", import.meta.url).href;
const VQ = new URL(import.meta.url).search;        // the build version, added to every address so a new build is never hidden by a cached copy
let py = null;
const post = (m, t) => postMessage(m, t || []);
const log = (text) => post({ type: "log", text });
// the words of an error: for one raised in Python, the last line of its traceback without the name of the exception class, which is what the user can act on
function plainError(err) {
  const msg = String((err && err.message) || err);
  if (!err || err.name !== "PythonError") return msg.split("\n").slice(-4).join(" | ").slice(0, 600);
  const last = msg.trim().split("\n").pop(), k = last.indexOf(": ");
  const words = k >= 0 && /^[\w.]*(Error|Exception)$/.test(last.slice(0, k)) ? last.slice(k + 2) : last;
  return (words || last).slice(0, 600);
}
const heapMB = () => (py ? Math.round(py._module.HEAPU8.length / 1e6) : 0);

// Pyodide downloads its packages without reporting progress, so the files are fetched here first, counting bytes, and Pyodide is
// handed them from memory: its own fetch calls are answered from `cache`.
const nativeFetch = self.fetch.bind(self);
const cache = new Map();
self.fetch = (input, init) => {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const buf = cache.get(raw.split("#")[0].split("?")[0]);
  if (buf) return Promise.resolve(new Response(buf, { status: 200, headers: { "Content-Type": raw.includes(".wasm") ? "application/wasm" : "application/octet-stream" } }));
  return nativeFetch(input, init);
};

async function download() {
  const sizes = await (await nativeFetch(BASE + "pyodide/files.json" + VQ)).json();
  const names = Object.keys(sizes).filter((n) => !/\.(mjs|js)$/.test(n) && n !== "pyodide-lock.json" && n !== "files.json").sort((a, b) => sizes[b] - sizes[a]);
  const total = names.reduce((s, n) => s + sizes[n], 0);
  let done = 0, last = 0;
  const t0 = performance.now(), samples = [[t0, 0]];
  const report = (force) => {
    const now = performance.now();
    if (!force && now - last < 200) return;
    last = now;
    samples.push([now, done]);
    while (samples.length > 2 && now - samples[0][0] > 8000) samples.shift();       // the speed is the last few seconds' average
    const [t1, d1] = samples[0];
    post({ type: "progress", done, total, rate: now > t1 ? (done - d1) / ((now - t1) / 1000) : 0, elapsed: (now - t0) / 1000 });
  };
  const queue = names.slice();
  const grab = async () => {
    for (let n = queue.shift(); n; n = queue.shift()) {
      const url = BASE + "pyodide/" + n, r = await nativeFetch(url + VQ);
      if (!r.ok) throw new Error(`${n}: HTTP ${r.status}`);
      if (!r.body) { const b = await r.arrayBuffer(); done += b.byteLength; cache.set(url, b); report(); continue; }
      const reader = r.body.getReader(), chunks = [];
      let len = 0;
      for (;;) {
        const { done: end, value } = await reader.read();
        if (end) break;
        chunks.push(value); len += value.length; done += value.length;
        report();
      }
      const out = new Uint8Array(len);
      let o = 0;
      for (const c of chunks) { out.set(c, o); o += c.length; }
      cache.set(url, out.buffer);
    }
  };
  report(true);
  await Promise.all([grab(), grab(), grab(), grab()]);
  report(true);
  return { total, seconds: (performance.now() - t0) / 1000 };
}

// PyOPIA's own holography steps (pyopia.instrument.holo), driven as the pipeline drives them.
const PYCODE = String.raw`
import time, json, base64, gc, io
_t = time.perf_counter()
import numpy as np
import pyopia.instrument.holo as holo
import pyopia.process
IMPORT_S = round(time.perf_counter() - _t, 2)
import pyopia_web
VERSIONS = json.dumps(pyopia_web.versions())
TEST_IM = None

def make_test_image(width, height):
    """A synthetic hologram for the memory test: a flat field with noise and some dark discs. Only its size matters for the test."""
    global TEST_IM
    rng = np.random.default_rng(1)
    im = 1 + 0.01 * rng.standard_normal((height, width))
    yy, xx = np.mgrid[0:height, 0:width]
    for _ in range(30):
        y, x = rng.integers(20, height - 20), rng.integers(20, width - 20)
        im[(yy - y) ** 2 + (xx - x) ** 2 < 36] = 0.5
    TEST_IM = im

def silcam_test(width, height, window, settings_json):
    """The memory test for SilCam images: a moving-average background of N synthetic images, then one more image analysed, all in a
    folder of their own. Only the size of the images matters for the memory; the last has a few dark discs to find."""
    import shutil
    import pyopia_web
    gc.collect()
    s = json.loads(settings_json)
    s['instrument'] = {**s.get('instrument', {}), 'kind': 'silcam'}
    s['background'] = {'mode': 'accurate', 'window': int(window), 'divide': True}
    rng = np.random.default_rng(1)
    im = np.clip(rng.normal(215, 3, (height, width, 1)), 0, 255).astype(np.uint8).repeat(3, axis=2)
    yy, xx = np.mgrid[0:height, 0:width]
    last = im.copy()
    for _ in range(20):
        y, x = rng.integers(40, height - 40), rng.integers(40, width - 40)
        last[(yy - y) ** 2 + (xx - x) ** 2 < 100] = 60
    del yy, xx
    def npy(a):
        b = io.BytesIO()
        np.save(b, a)
        return b.getvalue()
    bg_bytes, last_bytes = npy(im), npy(last)
    del im, last
    shutil.rmtree('/work-test', ignore_errors=True)
    t = time.perf_counter()
    A = pyopia_web.Analysis(s, '/work-test', {}, None)
    rows = []
    for k in range(int(window) + 1):
        name = 'D20240101T000000.%06d.silc' % k
        rows.append(A.run_file(name, last_bytes if k == window else bg_bytes, name))
    seconds = round(time.perf_counter() - t, 1)
    particles = rows[-1].get('particles', 0)
    status = rows[-1].get('status')
    del A, rows
    shutil.rmtree('/work-test', ignore_errors=True)
    gc.collect()
    if status != 'processed':
        raise ValueError('the test image was not processed')
    return json.dumps({'window': int(window), 'seconds': seconds, 'particles': particles})

class BlobFile(io.RawIOBase):
    """A read-only, seekable file over a browser File or Blob. A worker may read one synchronously, so a zip of any size is read in
    pieces (the central directory, then one member at a time) and never loaded whole."""
    def __init__(self, blob):
        import js
        self.blob, self.size, self.pos = blob, int(blob.size), 0
        self.reader = js.FileReaderSync.new()
    def readable(self): return True
    def seekable(self): return True
    def tell(self): return self.pos
    def seek(self, offset, whence=0):
        self.pos = offset if whence == 0 else self.pos + offset if whence == 1 else self.size + offset
        return self.pos
    def readinto(self, b):
        n = min(len(b), self.size - self.pos)
        if n <= 0:
            return 0
        b[:n] = bytes(self.reader.readAsArrayBuffer(self.blob.slice(self.pos, self.pos + n)).to_py())
        self.pos += n
        return n

_ZIPS = {}

def scan_zips(files, kind='holo'):
    """The image members of each zip as JSON, or the reason a zip was refused; the zips stay open for read_input."""
    import zipfile
    import pyopia_web
    _ZIPS.clear()
    entries, total = [], 0
    try:
        for i in range(len(files)):
            z, members, total = pyopia_web.scan_zip(io.BufferedReader(BlobFile(files[i]), buffer_size=1 << 20), total, pyopia_web.suffixes_for(kind))
            _ZIPS[i] = z
            entries += [{'zip': i, 'member': path, 'name': name, 'size': size} for path, name, size in members]
    except ValueError as e:
        return json.dumps({'error': str(e)})
    except (zipfile.BadZipFile, NotImplementedError) as e:
        return json.dumps({'error': f"a zip could not be read ({e})."})
    return json.dumps({'entries': entries})

def read_input(zip_index, member):
    """A file's bytes: a member of an open zip (zip_index 0 or more), or the file the page wrote (zip_index -1)."""
    return _ZIPS[zip_index].read(member) if zip_index >= 0 else open('/tmp/input.img', 'rb').read()

_A = None

def begin(settings_json, resume_json='', context_json='{}', names_json=''):
    import os
    global _A
    import logging, warnings, shutil
    logging.disable(logging.CRITICAL)
    warnings.filterwarnings('ignore')
    _A = None
    gc.collect()
    shutil.rmtree('/work', ignore_errors=True)
    import pyopia_web
    model = open('/tmp/model-run.bin', 'rb').read() if os.path.exists('/tmp/model-run.bin') else None      # a classifier model chosen on the page
    _A = pyopia_web.Analysis(json.loads(settings_json), '/work', json.loads(context_json), model)
    if resume_json:
        r = json.loads(resume_json)
        _A.restore(open('/tmp/resume.zip', 'rb').read(), open('/tmp/resume.state', 'rb').read(), r['rows'], r.get('prior_seconds', 0))
    if names_json:         # the centred background reads each image's neighbours from the whole list of files
        _A.plan(json.loads(names_json))

def probe(name, kind, zip_index, member):
    import pyopia_web
    try:
        return json.dumps(pyopia_web.image_size(read_input(zip_index, member), name, kind))
    except Exception:
        return json.dumps(None)

def bg_add(name, zip_index, member):
    try:
        data = read_input(zip_index, member)
    except Exception:            # a damaged or unsupported zip member: it is left out, as it is later
        return False
    return _A.bg_add(data, name)

def bg_done():
    _A.bg_done()

def stage_one(i, zip_index, member):
    try:
        _A.stage(i, read_input(zip_index, member))
    except Exception:            # a damaged zip member: it is left out of the backgrounds it would have joined
        pass

def run_one(name, source, zip_index, member):
    try:
        data = read_input(zip_index, member)
    except Exception as e:       # a damaged or unsupported zip member: skip the file and carry on
        return json.dumps(_A.skip(source, f"could not be read from the zip ({type(e).__name__})."))
    return json.dumps(_A.run_file(name, data, source))

def check_model():
    from pyopia_web_classify import Classifier
    c = Classifier(model_bytes=open('/tmp/model-check.bin', 'rb').read())
    return json.dumps({'classes': c.class_labels, 'sha256': c.model_hash, 'size': c.size})

def get_image(i, enhance=False):
    open('/tmp/img.png', 'wb').write(_A.image(i, bool(enhance)))

def make_montage(size, count, enhance, layout, rel_scale):
    made = _A.montage(size, count, enhance, layout, rel_scale)
    if made is None:
        return json.dumps(None)
    open('/tmp/montage.png', 'wb').write(made[0])
    return json.dumps(made[1])

def finish():
    summary, files = _A.finish()
    open('/tmp/result.zip', 'wb').write(_A.zip_bytes(files))
    open('/tmp/particles.csv', 'wb').write(files['particles.csv'])
    open('/tmp/size_distribution.csv', 'wb').write(files['size_distribution.csv'])
    open('/tmp/state.bin', 'wb').write(_A.state_bytes())
    return json.dumps(summary)

def run(n, dtype='float32'):
    gc.collect()
    imc = TEST_IM.copy()
    data = {'im_corrected': imc, 'settings': {'general': {'pixel_size': 4.4, 'threads': 1}},
            'holo_recon_params': dict(wavelength=658, n=1.33, offset=27, minZ=0, maxZ=0.5 * (n - 1), stepZ=0.5)}
    t = time.perf_counter()
    data = holo.Reconstruct(stack_clean=0.02, forward_filter_option=2, inverse_output_option=0, dtype=dtype)(data)
    t_rec = time.perf_counter() - t
    planes = data['im_stack'].shape[0]         # PyOPIA's stack is planes x rows x columns
    if planes != n:
        raise ValueError(f"expected {n} depth planes, the stack has {data['im_stack'].shape}")
    stack_sum = float(np.sum(data['im_stack'], dtype=np.float64))
    imc_sum = float(imc.sum())
    stack_mb = data['im_stack'].nbytes / 1e6
    t = time.perf_counter()
    data = holo.Focus(stacksummary_function='max_map', threshold=0.97, focus_function='find_focus_sobel',
                      increase_depth_of_field=False, merge_adjacent_particles=2)(data)
    t_foc = time.perf_counter() - t
    rp, ifc = data['stack_rp'], data['stack_ifocus']
    out = dict(planes=planes, stack_mb=round(stack_mb), t_reconstruct=round(t_rec, 2), t_focus=round(t_foc, 2),
               per_plane_ms=round(1000 * t_rec / planes, 1), particles=len(rp), stack_sum=stack_sum, imc_sum=imc_sum)
    del data
    gc.collect()
    return json.dumps(out)
`;

// how a file reaches Python: its bytes go into the file system, or it is a member of a zip that is already open
function useInput(m) {
  py.globals.set("_zi", m.zip ? m.zip.index : -1);        // not null: Pyodide does not turn a JavaScript null into None
  py.globals.set("_zm", m.zip ? m.zip.member : "");
  if (!m.zip) py.FS.writeFile("/tmp/input.img", new Uint8Array(m.bytes));
}

onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === "init") {
      const T = {};
      let t = performance.now();
      if (typeof WebAssembly === "undefined") throw new Error("this browser has no WebAssembly");
      post({ type: "phase", text: "download" });
      log("Downloading the files…");
      const dl = await download();
      T.download_s = +dl.seconds.toFixed(1);
      T.download_mb = +(dl.total / 1e6).toFixed(1);
      log(`Downloaded ${T.download_mb} MB in ${T.download_s} s.`);
      post({ type: "phase", text: "start" });
      t = performance.now();
      log("Loading the Python runtime…");
      const { loadPyodide } = await import(BASE + "pyodide/pyodide.mjs" + VQ);
      const lock = await (await fetch(BASE + "pyodide/pyodide-lock.json" + VQ)).text();
      py = await loadPyodide({ indexURL: BASE + "pyodide/", lockFileContents: lock, packageBaseUrl: BASE + "pyodide/", stdLibURL: BASE + "pyodide/python_stdlib.zip", stdout: log, stderr: () => {} });
      T.runtime_s = +((performance.now() - t) / 1000).toFixed(1);
      post({ type: "phase", text: "packages" });
      log(`Pyodide ${py.version} ready in ${T.runtime_s} s. Unpacking numpy, scipy, pandas, scikit-image and the rest…`);
      t = performance.now();
      await py.loadPackage(Object.keys(JSON.parse(lock).packages), { messageCallback: () => {}, errorCallback: (s) => log("! " + s) });
      T.packages_s = +((performance.now() - t) / 1000).toFixed(1);
      log(`Packages loaded in ${T.packages_s} s.`);
      post({ type: "phase", text: "pyopia" });
      t = performance.now();
      for (const z of ["pyopia.zip", "extras.zip"]) {
        const buf = await (await fetch(BASE + "pyodide/" + z + VQ)).arrayBuffer();
        py.unpackArchive(new Uint8Array(buf), "zip", { extractDir: "/lib" });
      }
      py.runPython("import sys; sys.path.insert(0, '/lib')");
      py.runPython(PYCODE);
      T.pyopia_s = +((performance.now() - t) / 1000).toFixed(1);
      T.import_s = py.globals.get("IMPORT_S");
      const versions = JSON.parse(py.globals.get("VERSIONS"));
      log(`PyOPIA imported (${T.import_s} s of that is the import itself).`);
      cache.clear();          // the downloaded files are no longer needed in memory
      post({ id: m.id, ok: true, timings: T, heap: heapMB(), pyodide: py.version, versions });
    } else if (m.type === "test_image") {          // a synthetic hologram for the memory test
      py.globals.set("_w", m.width); py.globals.set("_h", m.height);
      py.runPython("make_test_image(_w, _h)");
      post({ id: m.id, ok: true, heap: heapMB() });
      post({ id: m.id, ok: true, heap: heapMB() });
    } else if (m.type === "begin") {
      py.globals.set("_s", JSON.stringify(m.settings));
      let resume = "";
      if (m.resume) {
        py.FS.writeFile("/tmp/resume.zip", new Uint8Array(m.resume.zip));
        py.FS.writeFile("/tmp/resume.state", new Uint8Array(m.resume.state));
        resume = JSON.stringify({ rows: m.resume.rows, prior_seconds: m.resume.prior_seconds });
      }
      py.globals.set("_r", resume);
      py.globals.set("_c", JSON.stringify(m.context || {}));
      try { py.FS.unlink("/tmp/model-run.bin"); } catch (e) { /* none was kept */ }
      if (m.model) py.FS.writeFile("/tmp/model-run.bin", new Uint8Array(m.model));
      py.globals.set("_names", m.names ? JSON.stringify(m.names) : "");
      py.runPython("begin(_s, _r, _c, _names)");
      post({ id: m.id, ok: true, heap: heapMB() });
    } else if (m.type === "scan") {                    // the image members of some zip files chosen on the device
      py.globals.set("_zf", m.files);
      py.globals.set("_kind", m.kind === "silcam" ? "silcam" : "holo");
      const scanned = JSON.parse(py.runPython("scan_zips(_zf, _kind)"));
      if (scanned.error) throw new Error(scanned.error);
      post({ id: m.id, ok: true, entries: scanned.entries });
    } else if (m.type === "probe") {                    // the size of one image, from its header
      useInput(m);
      py.globals.set("_name", m.name); py.globals.set("_kind", m.kind === "silcam" ? "silcam" : "holo");
      post({ id: m.id, ok: true, size: JSON.parse(py.runPython("probe(_name, _kind, _zi, _zm)")) });
    } else if (m.type === "silcam_test") {            // the SilCam memory test at one background size
      py.globals.set("_w", m.width); py.globals.set("_h", m.height); py.globals.set("_n", m.window); py.globals.set("_s", JSON.stringify(m.settings));
      const result = JSON.parse(py.runPython("silcam_test(_w, _h, _n, _s)"));
      post({ id: m.id, ok: true, result, heap: heapMB() });
    } else if (m.type === "bgadd") {
      useInput(m);
      py.globals.set("_name", m.name);
      py.runPython("bg_add(_name, _zi, _zm)");
      post({ id: m.id, ok: true });
    } else if (m.type === "stage") {                   // the bytes of a file, kept for the centred background of its neighbours
      useInput(m);
      py.globals.set("_si", m.index);
      py.runPython("stage_one(_si, _zi, _zm)");
      post({ id: m.id, ok: true });
    } else if (m.type === "bgdone") {
      py.runPython("bg_done()");
      post({ id: m.id, ok: true, heap: heapMB() });
    } else if (m.type === "file") {
      useInput(m);
      py.globals.set("_name", m.name); py.globals.set("_source", m.source);
      const row = JSON.parse(py.runPython("run_one(_name, _source, _zi, _zm)"));
      post({ id: m.id, ok: true, row, heap: heapMB() });
    } else if (m.type === "image") {
      py.globals.set("_i", m.index);
      py.globals.set("_e", !!m.enhance);
      py.runPython("get_image(_i, _e)");
      const png = py.FS.readFile("/tmp/img.png");
      post({ id: m.id, ok: true, png: png.buffer }, [png.buffer]);
    } else if (m.type === "finish") {
      const summary = JSON.parse(py.runPython("finish()"));
      const read = (p) => { const b = py.FS.readFile(p); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
      const out = { zip: read("/tmp/result.zip"), particles: read("/tmp/particles.csv"), sizes: read("/tmp/size_distribution.csv"), state: read("/tmp/state.bin") };
      post({ id: m.id, ok: true, summary, ...out, heap: heapMB() }, [out.zip, out.particles, out.sizes, out.state]);
    } else if (m.type === "model") {                    // check a classifier model file chosen on the page, and say what it classifies
      py.FS.writeFile("/tmp/model-check.bin", new Uint8Array(m.model));
      const info = JSON.parse(py.runPython("check_model()"));
      post({ id: m.id, ok: true, info });
    } else if (m.type === "montage") {                 // a montage of the particles found so far, from the images kept for the run
      py.globals.set("_m", [m.size, m.count, !!m.enhance, m.layout === "circular" ? "circular" : "square", Number(m.relScale) || 1]);
      const info = JSON.parse(py.runPython("make_montage(*_m.to_py())"));
      if (!info) return post({ id: m.id, ok: true, info: null, heap: heapMB() });
      const png = py.FS.readFile("/tmp/montage.png");
      const buf = png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength);
      post({ id: m.id, ok: true, info, png: buf, heap: heapMB() }, [buf]);
    } else if (m.type === "run") {
      const t = performance.now();
      py.globals.set("_n", m.n); py.globals.set("_dt", m.dtype || "float32");
      const out = JSON.parse(py.runPython("run(_n, _dt)"));
      out.wall_s = +((performance.now() - t) / 1000).toFixed(2);
      post({ id: m.id, ok: true, result: out, heap: heapMB() });
    }
  } catch (err) {
    post({ id: m.id, ok: false, error: plainError(err) });
  }
};
