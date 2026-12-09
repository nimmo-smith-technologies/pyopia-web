// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
"use strict";
// The analysis page: settings, a choice of files, PyOPIA's holography pipeline run over them in the browser (Python in WebAssembly,
// see analysis-worker.js and pysrc/pyopia_web.py), a results summary, and saving the outputs.

(() => {
  const $ = (id) => document.getElementById(id);
  const SCRIPT_URL = document.currentScript ? document.currentScript.src : location.href;
  const rel = (p) => { const u = new URL(p, SCRIPT_URL); u.search = new URL(SCRIPT_URL).search; return u.href; };      // keeps the build version in the address
  const IMG = { w: 1600, h: 1200 };         // the image size the memory estimates and the memory test assume, which the page states beside the estimate
  const AXIS_KEY = "pyopia-web.chart-axis";
  const KEYS = { run: "pyopia-web.running", res: "pyopia-web.results", init: "pyopia-web.init", batch: "pyopia-web.batch" };
  const SETTINGS_KEY = "pyopia-web.settings";
  let worker = null, nextId = 1, ready = false, busy = false, loading = null;
  const pending = new Map();
  let init = null;                  // timings of the load
  let results = [];                 // finished memory-test rungs, kept for the tab so a restart does not lose them
  let outputs = null;               // the saved-file blobs of the last run

  // browser storage can be missing or refuse writes, so every use is guarded and the page works without it
  const webStore = (storage) => ({
    get: (k) => { try { return JSON.parse(storage().getItem(k)); } catch (e) { return null; } },
    set: (k, v) => { try { storage().setItem(k, JSON.stringify(v)); } catch (e) { /* not kept */ } },
    del: (k) => { try { storage().removeItem(k); } catch (e) { /* not kept */ } },
  });
  const store = webStore(() => sessionStorage), local = webStore(() => localStorage);
  const stem = (name) => name.replace(/\.[^.]+$/, "");
  const pyopiaVersion = (v) => `${v.pyopia || "unknown"}${v.source ? " (" + v.source + ")" : ""}`;
  const notice = (text) => { $("notice").hidden = !text; $("notice").textContent = text || ""; };
  const showError = (text) => { $("procerr").textContent = text; $("procerr").hidden = false; };
  const autosaveNote = (text) => { $("autosave").hidden = false; $("autosave").textContent = text; };
  const fmtTime = (s) => { s = Math.max(0, Math.round(s)); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`; };
  const el = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };

  // ---- the browser ----------------------------------------------------------------------------------------------------
  const engine = () => {
    const u = navigator.userAgent;
    let m;
    if ((m = /Firefox\/(\d+)/.exec(u))) return `Firefox ${m[1]} (Gecko)`;
    if ((m = /(?:Edg|EdgA|EdgiOS)\/(\d+)/.exec(u))) return `Edge ${m[1]} (Chromium)`;
    if ((m = /(?:Chrome|CriOS)\/(\d+)/.exec(u))) return `Chromium-based browser ${m[1]}`;
    if ((m = /Version\/(\d+)[.\d]* .*Safari/.exec(u))) return `Safari ${m[1]} (WebKit)`;
    if (/AppleWebKit/.test(u)) return "WebKit view inside another app";
    return "unknown browser";
  };
  const browserInfo = () => {
    return navigator.deviceMemory ? `about ${navigator.deviceMemory} GB of memory reported` : "no memory figure reported";      // the page uses one core, so the number of cores is not reported
  };
  let build = null;                 // the build's version.json, when the site has one
  fetch(rel("version.json")).then((r) => (r.ok ? r.json() : null)).then((v) => {
    if (!v) return;
    build = v;
    $("buildinfo").textContent = `Version ${v.pyopia_web}. Engine: Pyodide ${v.pyodide}, Python ${v.python}, ${v.pyopia_source}.`;
    summary();
  }).catch(() => { /* a copy without version.json shows no version */ });
  $("browserinfo").textContent = `This browser: ${engine()}, ${browserInfo()}.`;

  // ---- settings -------------------------------------------------------------------------------------------------------
  const { SCHEMA, fields, defaultFor, docsFor } = window.pyopiaSchema;
  const inputs = {}, labels = {}, groupBoxes = [];
  const P = window.pyopiaProfiles;
  let activeProfile = null;         // the instrument profile whose button was pressed last
  const exampleProfiles = [];       // the instrument profiles the page offers as example settings: {profile, kind, fromAddress}
  const sizeMeasured = { holo: false, silcam: false };         // whether the image size comes from the files chosen
  let lockedKind = null;            // the one kind of images the page offers, when profiles/index.json says so

  function buildSettings() {
    for (const [group, list] of SCHEMA) {
      const host = group === "Instrument" ? $("instrumenthost") : $("fields");         // the kind of images is chosen with the files
      const fs = el("fieldset"), lg = el("legend", group), grid = el("div", null, "fields");
      const doc = docsFor(group);
      if (doc) {
        const a = el("a", "docs", "doclink");
        a.href = doc; a.target = "_blank"; a.rel = "noopener noreferrer";
        a.title = "PyOPIA's documentation for these settings";
        a.setAttribute("aria-label", `PyOPIA documentation for ${group}`);
        lg.append(" ", a);
      }
      fs.append(lg, grid);
      const mine = fields.filter((x) => list.some((l) => l[0] === x.key));
      groupBoxes.push([fs, mine.map((f) => f.key)]);
      for (const f of mine) {
        const lab = el("label", null, "field" + (f.type === "check" ? " check" : ""));
        const span = el("span", f.label + (f.unit ? ` (${f.unit})` : ""));
        let inp;
        if (f.type === "select") {
          inp = el("select");
          for (const [v, t] of f.options) { const o = el("option", t); o.value = String(v); inp.append(o); }
        } else {
          inp = el("input");
          inp.type = f.type === "check" ? "checkbox" : f.type === "text" ? "text" : "number";
          if (f.type === "text") { inp.maxLength = f.max; inp.autocomplete = "off"; inp.placeholder = "not specified"; }
          if (f.type === "number") { inp.min = f.min; inp.max = f.max; inp.step = f.step; inp.inputMode = "decimal"; }
        }
        inp.id = "set-" + f.key.replace(".", "-");
        inp.addEventListener("input", onSettingsChange);
        inp.addEventListener("change", onSettingsChange);
        inputs[f.key] = inp;
        labels[f.key] = lab;
        if (f.type === "check") lab.append(inp, span); else lab.append(span, inp);
        grid.append(lab);
      }
      host.append(fs);
    }
  }
  function setValue(f, v) {
    const inp = inputs[f.key];
    if (f.type === "check") inp.checked = !!v; else inp.value = String(v);
  }
  const kindNow = () => (inputs["instrument.kind"].value === "silcam" ? "silcam" : "holo");
  // show the settings that belong to the kind of images, and the file types and tools that go with it
  function syncKind() {
    const k = kindNow();
    for (const f of fields) labels[f.key].hidden = !f.kinds.includes(k);
    if (lockedKind) labels["instrument.kind"].hidden = true;         // nothing to choose
    for (const [box, keys] of groupBoxes) box.hidden = keys.every((key) => labels[key].hidden);
    $("classbox").hidden = k !== "silcam";
    for (const e of document.querySelectorAll("#exampledata [data-kind]")) e.hidden = !!lockedKind && e.dataset.kind !== lockedKind;      // a page offering one kind shows only its data
    $("memholo").hidden = k !== "holo";
    $("memsil").hidden = k !== "silcam";
    showTestSize();
    syncExample();
    $("picker").accept = k === "silcam" ? ".silc,.bsilc,.bmp,.zip" : ".pgm,.tif,.tiff,.png,.zip";
  }
  function applySettings(values) {
    if (lockedKind) values = { ...values, "instrument.kind": lockedKind };         // a profile or a saved copy cannot change the kind
    const kind = values["instrument.kind"] === "silcam" ? "silcam" : "holo";        // a profile or a saved copy may set the kind
    for (const f of fields) setValue(f, f.key in values ? values[f.key] : defaultFor(f, kind));
    syncKind();
  }
  function flat() { const o = {}; for (const f of fields) { const i = inputs[f.key]; o[f.key] = f.type === "check" ? i.checked : i.value; } return o; }
  function readSettings() {
    const s = {}, errors = [], kind = kindNow();
    for (const f of fields) {
      const i = inputs[f.key], hidden = !f.kinds.includes(kind);        // a setting for the other kind of images is not checked, and a bad value is replaced
      let v;
      if (f.type === "check") v = i.checked;
      else if (f.type === "select") v = typeof f.def === "number" ? Number(i.value) : i.value;
      else if (f.type === "text") {
        v = i.value.trim();
        const bad = v.length > f.max || /[\u0000-\u001f\u007f]/.test(v);
        i.setAttribute("aria-invalid", bad ? "true" : "false");
        if (bad) errors.push(`${f.label} must be plain text of up to ${f.max} characters.`);
      } else {
        v = i.value === "" ? NaN : Number(i.value);
        const bad = !Number.isFinite(v) || v < f.min || v > f.max;
        i.setAttribute("aria-invalid", bad && !hidden ? "true" : "false");
        if (bad && hidden) v = defaultFor(f, kind);
        else if (bad) errors.push(`${f.label} must be a number from ${f.min} to ${f.max}.`);
      }
      const [a, b] = f.key.split(".");
      (s[a] = s[a] || {})[b] = v;
    }
    if (!errors.length && kind === "holo" && s.depth.max_z <= s.depth.min_z) errors.push("The end depth must be greater than the start depth.");
    s.profile = profileInfo();
    return { s, errors };
  }
  // the number of planes PyOPIA makes: the length of numpy.arange over the same expression
  const nPlanes = (d) => Math.ceil((((d.max_z + d.step_z) * 1e-3) - d.min_z * 1e-3) / (d.step_z * 1e-3));
  // The memory test, which only reconstructs, measured in Chromium 153 with pyopia-nst 2.20.0.2 in Pyodide 314.0.7 on a 1600 x 1200 hologram at 11, 21, 41, 51 and
  // 101 planes. Double precision: 598 / 700 / 992 / 1130 / 1913 MB, which is about 440 MB plus 7.6 bytes per pixel per plane. Single precision: 406 / 487 /
  // 692 / 692 / 1119 MB, which is about 370 MB plus 4.1 bytes per pixel per plane. Each intercept is the smallest that covers every reading. One run each.
  const curDtype = () => { try { return readSettings().s.recon.dtype; } catch (e) { return "float32"; } };
  const stackMb = (planes, dtype) => {
    const single = (dtype || curDtype()) === "float32";
    return (single ? 370 : 440) + (single ? 4.1 : 7.6) * IMG.w * IMG.h / 1e6 * planes;
  };
  // A whole run, measured the same way with 12 sample holograms (peak engine memory in a fresh page, 8 runs per precision: 11 planes with moving average
  // backgrounds of 1, 2, 5 and 10 files, 21, 41 and 51 planes with 5 files, 51 planes with 10). A least-squares fit gave, in single precision, 372 MB plus
  // 9.3 MB per plane plus 23 MB per background file, and in double precision 421 MB plus 16.6 MB per plane plus 23 MB per background file, with readings
  // within 34 MB of the fit. Per pixel that is 4.9 or 8.6 bytes per plane and 12 bytes per background file (not the 8 bytes of one image, which is what the
  // 2.19.0 estimate assumed). The intercepts are raised to 400 and 440 MB so the estimate is above every reading but two, which it is within 5 MB of. A background from all the files
  // measured 487 MB (single) and 620 MB (double) at 11 planes, below the estimate for one background file, so it is counted as one.
  // the files held for the background: all of them make one image (counted as one), none make no background
  const bgFiles = (s) => (s.background.mode === "all" ? 1 : s.background.mode === "none" ? 0 : s.background.window);      // a centred background keeps as many frames as a moving one
  const memoryMb = (s, planes) => {
    const single = s.recon.dtype === "float32", px = IMG.w * IMG.h / 1e6;
    return Math.round((single ? 400 : 440) + (single ? 4.9 : 8.6) * px * planes + 12 * px * bgFiles(s));
  };
  // SilCam images: PyOPIA holds each as three float64 planes, F MB for an image (122 MB at 2464 x 2056 pixels). With pyopia-nst 2.20.0.3 and 2.20.0.5, which keep
  // the background's frames as 8-bit integers, a moving average of 1 to 5 files peaked at 1,257 MB in Chromium (each measured in a fresh page,
  // on the page's own SilCam test of 2464 x 2056 images), 8 files at 1,379 MB and 10 files at 1,378 MB. The heap grows in steps, so the smaller
  // backgrounds may need less than the figure; it is the same for all of them. With 2.20.0.2 the peaks were 1,576 / 1,794 / 2,159 / 2,645 MB at 1 / 2 / 3 / 5 files.
  // The fit to that test is 456 MB + F * (6.6 + 0.33 per file beyond 5), a little high beyond 8 files. Real runs of PyOPIA's ten example images (5 runs on the
  // live page, 2.20.0.6) peaked at 1,429 MB (1 and 2 files), 1,566 (3), 1,444 (5) and 1,581 (8): 170 to 320 MB above the test, so 310 MB is added to the base.
  // A background from all the files was 1,308 MB with 2.20.0.2 and was not measured again. Runs with the classifier were not measured.
  // The size of the example images is assumed, and stated beside the estimate.
  const SIL = { w: 2464, h: 2056 };
  const silcamMb = (s) => Math.round(766 + (24 * SIL.w * SIL.h / 1e6) * (s.background.mode === "all" ? 6.6 : 6.6 + 0.33 * Math.max(0, bgFiles(s) - 5)));

  // What this browser has managed, kept between visits so the estimate can say whether a run is likely to fit: `ok` is the most engine memory (MB)
  // a test or run has completed with, `fail` the smallest estimate (MB) at which one ran out. Before there is a failure, the first guess is from a
  // phone that completed a run estimated at about 1,240 MB and crashed at about 1,470 MB. Those estimates followed the engine's memory
  // closely, and the phone's limit is in memory rather than in estimates, so the figure is kept; it was not measured again with 2.20.0.6.
  // A desktop browser that reports 8 GB or more has completed runs of 1.9 GB and more, so its first guess is 2,000 MB; any other browser keeps 1,250 MB.
  const MEMORY_KEY = "pyopia-web.memory";
  const firstGuessMb = () => (navigator.deviceMemory >= 8 && !/Android|iPhone|iPad|Mobile/.test(navigator.userAgent) ? 2000 : 1250);
  const device = () => local.get(MEMORY_KEY) || {};
  function remember(change) {
    const d = device();
    if (change.ok != null) { d.ok = Math.max(d.ok || 0, change.ok); if (d.fail != null && d.ok >= d.fail) delete d.fail; }
    if (change.fail != null) { d.fail = d.fail != null ? Math.min(d.fail, change.fail) : change.fail; if (d.ok != null && d.fail <= d.ok) delete d.ok; }
    local.set(MEMORY_KEY, d);
    showDevice();
  }
  const deviceText = (d) => `${d.ok != null ? `completed with about ${d.ok} MB` : "nothing completed yet"}${d.fail != null ? `, ran out at about ${d.fail} MB` : ""}`;
  function showDevice() {
    const d = device(), note = $("devmem");
    note.hidden = d.ok == null && d.fail == null;
    note.textContent = `Remembered for this browser: ${deviceText(d)}. Clear results forgets this.`;
    $("memsummary").textContent = d.ok == null && d.fail == null ? "" : deviceText(d);
    derived();
    summary();
  }
  function derived() {
    const { s, errors } = readSettings(), d = $("derived");
    d.classList.remove("warn");
    if (errors.length) { d.textContent = errors[0]; d.classList.add("warn"); $("setsummary").textContent = "needs attention"; return; }
    const silcam = s.instrument.kind === "silcam", planes = silcam ? 0 : nPlanes(s.depth), mem = silcam ? silcamMb(s) : memoryMb(s, planes);
    $("setsummary").textContent = (silcam ? `SilCam, ${s.optics.pixel_um} µm pixels, ${s.optics.path_length_mm} mm path, ${s.background.mode === "none" ? "no background correction" : "background of " + (s.background.mode === "all" ? "all the files" : s.background.window + " files")}`
      : `${s.optics.pixel_um} µm, ${s.optics.wavelength_nm} nm, ${s.depth.min_z} to ${s.depth.max_z} mm in ${s.depth.step_z} mm steps (${planes} planes)`);
    const known = device(), less = silcam ? "a smaller background window" : "fewer planes (a larger step or a shorter depth)";
    let warning = "";
    if (known.fail != null && mem >= known.fail) warning = ` A run in this browser ran out of memory at about ${known.fail} MB, so this will probably not fit. Use ${less}.`;
    else if (known.fail == null && mem > Math.max(firstGuessMb(), known.ok || 0)) warning = ` That may not fit in this browser. ${less[0].toUpperCase() + less.slice(1)} uses less memory.`;
    d.classList.toggle("warn", warning !== "");
    // flag the Settings card from what this browser has managed: over (a run ran out at or below this), tight (the first guess is exceeded),
    // fits (a test or run has completed with at least this much), or unflagged when nothing is known
    const flag = known.fail != null && mem >= known.fail ? "over" : known.ok != null && mem <= known.ok ? "fits" : warning ? "tight" : "";
    $("settings").dataset.memory = flag;
    if (flag) $("setsummary").textContent += flag === "fits" ? ", fits in this browser" : ", may not fit in this browser";
    const size = silcam ? SIL : IMG;
    d.textContent = `${silcam ? "" : planes + " depth planes, "}${silcam ? "About" : "about"} ${mem.toLocaleString()} MB of memory for ${size.w} x ${size.h} images.${warning}`;
  }
  const syncWindow = () => {          // the number of files is not used when the background is made from all the files or there is none, and "divide" needs one
    const m = inputs["background.mode"].value;
    inputs["background.window"].disabled = m === "all" || m === "none";
    inputs["background.divide"].disabled = m === "none";
  };
  function onSettingsChange() { local.set(SETTINGS_KEY, flat()); syncWindow(); derived(); filesInfo(); }
  buildSettings();
  applySettings(local.get(SETTINGS_KEY) || {});
  syncWindow();
  const PROMPTS = {
    holo: "Choose hologram images (PGM, TIFF or PNG), a folder of them, or zip files. The files are read here and go nowhere else.",
    silcam: "Choose SilCam images (.silc, .bsilc or .bmp) named by their recording time (D<yyyymmddThhmmss.ffffff>), a folder of them, or zip files. The files are read here and go nowhere else.",
  };
  const setPrompt = () => { $("localinfo").textContent = PROMPTS[kindNow()] + (lockedKind ? "" : " The kind of images is set from the files, or choose it above."); };
  function switchKind(k) {              // as if chosen in the Instrument section: the defaults, file types and prompt follow
    inputs["instrument.kind"].value = k;
    inputs["instrument.kind"].dispatchEvent(new Event("change"));
  }
  inputs["instrument.kind"].addEventListener("change", () => {          // the defaults that differ by kind of images, and files of the other kind no longer fit
    const k = kindNow();
    for (const f of fields) if (Object.keys(f.defs).length) setValue(f, defaultFor(f, k));
    syncKind();
    localEntries = [];
    onFilesChanged();
    setPrompt();
    onSettingsChange();
  });
  setPrompt();

  // ---- profiles: instrument profiles set defaults and file name patterns, a brand profile sets a title, logo and colours -------
  const PAGE_BASE = new URL(".", SCRIPT_URL).href;
  const sameValue = (f, v) => (f.type === "check" ? inputs[f.key].checked === v : f.type === "number" ? Number(inputs[f.key].value) === v : inputs[f.key].value === String(v));      // select and text compare as text
  function profileInfo() {      // which profile the values came from, and whether they have been changed since
    if (!activeProfile) return null;
    const changed = fields.some((f) => f.key in activeProfile.settings && !sameValue(f, activeProfile.settings[f.key]));
    return { id: activeProfile.id, modified: changed };
  }
  function applyProfile(p) {
    activeProfile = p;
    applySettings(p.settings);
    $("presetnote").textContent = p.note;
    onSettingsChange();
  }
  async function fetchJson(url) {
    const r = await fetch(url, { cache: "no-cache" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }
  // the example settings for the kind of images chosen: the profile named in the address if it fits, else the first that does
  function exampleFor(kind) {
    const fits = exampleProfiles.filter((e) => !e.kind || e.kind === kind);
    return fits.find((e) => e.fromAddress) || fits[0] || null;
  }
  function syncExample() {
    const e = exampleFor(kindNow());
    $("useexample").disabled = !e;
    $("useexample").textContent = (e && e.profile.button) || "Use example settings";      // the profile may name its own button
  }
  $("useexample").addEventListener("click", () => { const e = exampleFor(kindNow()); if (e) applyProfile(e.profile); });
  async function loadProfiles() {
    const problems = [], seen = new Set();
    let index = {};
    try { index = await fetchJson(rel("profiles/index.json")); } catch (e) { /* no index: the settings keep their defaults */ }
    const kinds = P.allowedKinds(index.kinds);
    if (kinds.problem) problems.push(kinds.problem + ".");
    const blocks = P.hiddenBlocks(index.hide);
    if (blocks.problem) problems.push(blocks.problem + ".");
    for (const name of blocks.hide) for (const e of document.querySelectorAll(`[data-block="${name}"]`)) e.hidden = true;
    if (kinds.lock) {
      lockedKind = kinds.lock;
      inputs["instrument.kind"].value = lockedKind;
      inputs["instrument.kind"].dispatchEvent(new Event("change"));         // the same changes as choosing it: defaults, file types, prompt
    }
    const wanted = (Array.isArray(index.instruments) ? index.instruments.slice(0, 10) : []).map((n) => ({ name: n, url: P.profileUrl("profiles/" + n, PAGE_BASE) }));
    const fromAddress = new URLSearchParams(location.search).get("profile");
    if (fromAddress != null) wanted.push({ name: fromAddress, url: P.profileUrl(fromAddress, PAGE_BASE), fromAddress: true });
    for (const w of wanted) {
      if (!w.url) { problems.push(`${String(w.name).slice(0, 60)}: not a .json file in this page's folder.`); continue; }
      try {
        const v = P.validateInstrument(await fetchJson(w.url), fields);
        if (!v.ok) { problems.push(`${w.name}: ${v.errors.join("; ")}.`); continue; }
        if (v.ignored.length) problems.push(`${w.name}: these settings are not known here and were ignored: ${v.ignored.join(", ")}.`);
        const pk = v.profile.settings["instrument.kind"];
        if (lockedKind && pk && pk !== lockedKind) { problems.push(`${w.name}: is for other images than this page offers.`); continue; }
        if (seen.has(v.profile.id)) continue;
        seen.add(v.profile.id);
        exampleProfiles.push({ profile: v.profile, kind: pk || null, fromAddress: !!w.fromAddress });
      } catch (e) { problems.push(`${w.name}: could not be read (${e.message}).`); }
    }
    if (typeof index.brand === "string") {
      const url = P.profileUrl("profiles/" + index.brand, PAGE_BASE);
      try {
        if (!url) throw new Error("not a .json file in this page's folder");
        const v = P.validateBrand(await fetchJson(url), PAGE_BASE);
        if (!v.ok) problems.push(`${index.brand}: ${v.errors.join("; ")}.`); else applyBrand(v.brand, problems);
      } catch (e) { problems.push(`${index.brand}: could not be used (${e.message}).`); }
    }
    const msg = $("profilemsg");
    msg.hidden = !problems.length;
    msg.textContent = problems.length ? "Profiles: " + problems.join(" ") : "";
    msg.classList.toggle("bad", problems.length > 0);
    syncExample();
  }
  function applyBrand(b, problems) {
    if (b.title) { document.title = b.title; $("brandtitle").textContent = b.title; }
    if (b.logo) {
      const img = $("brandlogo");
      img.onerror = () => { img.onerror = null; img.alt = ""; img.src = "logo.svg"; };       // a logo that cannot be loaded gives way to the default one
      img.alt = b.title || "";
      img.src = b.logo;
      img.hidden = false;
    }
    const css = P.brandCss(b);
    if (!css) return;
    if ("adoptedStyleSheets" in document && typeof CSSStyleSheet === "function") {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    } else problems.push("the brand colours were not applied because this browser cannot set them.");
  }

  // ---- files ----------------------------------------------------------------------------------------------------------
  function nameFor(t, ext = ".pgm") {         // PyOPIA reads a frame's time from its name: D<yyyymmdd>T<hhmmss>.<microseconds>
    const sec = Math.floor(t), micro = String(Math.min(999999, Math.round((t - sec) * 1e6))).padStart(6, "0");      // rounded: the seconds are a float, and flooring lost a microsecond
    return "D" + new Date(sec * 1000).toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "") + "." + micro + ext;
  }
  // the recording time (UTC, seconds) in a frame's name: the active profile's patterns first, then PyOPIA's own; null if none matches
  const timeFromName = (name) => P.timeFromName(name, activeProfile ? activeProfile.filenames : []);
  let engineDirty = false;                    // a test or run has used the engine, so its WebAssembly memory has grown and cannot shrink again
  let lastChoice = null;                      // the files last chosen, to read again after the engine restarts
  let localEntries = [];                      // frames chosen on this device: {name, size, file} or {name, size, zip: {index, member}}
  function onFilesChanged() {
    const n = localEntries.length;
    $("from").max = $("to").max = n;
    $("from").disabled = $("to").disabled = n === 0;
    $("from").value = n ? 1 : "";
    $("to").value = n ? Math.min(n, 200) : "";
    filesInfo();
  }
  function range() {
    const n = localEntries.length, a = Math.round(Number($("from").value)), b = Math.round(Number($("to").value));
    if (!Number.isFinite(a) || !Number.isFinite(b) || a < 1 || b > n || a > b) return null;
    return { a, b, n: b - a + 1 };
  }
  function filesInfo() {
    const r = range(), mode = $("set-background-mode").value, allMode = mode === "all", w = Math.round(Number($("set-background-window").value)) || 0, info = $("filesinfo");
    info.classList.remove("bad");
    if (!localEntries.length) { info.textContent = "Choose the files to analyse above, then set the range."; return; }
    if (!r) { info.textContent = `Choose files from 1 to ${localEntries.length.toLocaleString()}, with the first no later than the last.`; info.classList.add("bad"); return; }
    let t = `${r.n} file${r.n === 1 ? "" : "s"}. `;
    if (mode === "none") t += "There is no background correction, and every file is analysed.";
    else if (mode === "centred") {
      t += `Each file's background is made from the ${w} nearest files, before and after it, and every file is analysed.`;
      if (r.n < 2) { t += " Choose at least two files."; info.classList.add("bad"); }
    } else if (allMode) t += "The background is the mean of all of them, and every file is analysed.";
    else {
      t += `The first ${w} build the background, `;
      if (r.n <= w) { t += "so there would be nothing left to analyse. Choose more files or a smaller background window."; info.classList.add("bad"); }
      else t += `leaving ${r.n - w} to analyse.`;
    }
    info.textContent = t;
  }
  function selectedFiles() {
    const r = range(), out = [];
    for (let i = r.a - 1; i < r.b; i++) {
      const e = localEntries[i], t = timeFromName(e.name), ext = (/\.[^.]+$/.exec(e.name) || [".pgm"])[0].toLowerCase();
      // a time found in the name is passed on in PyOPIA's form; otherwise the file keeps its own name, so PyOPIA can read any time embedded in the image
      out.push({ local: e, name: t != null ? nameFor(t, ext) : e.name });
    }
    return out;
  }
  // ---- files from this device -----------------------------------------------------------------------------------------------
  const imgExt = () => (kindNow() === "silcam" ? /\.(silc|bsilc|bmp)$/i : /\.(pgm|tiff?|png)$/i);
  const KIND_EXT = { silcam: /\.(silc|bsilc|bmp)$/i, holo: /\.(pgm|tiff?|png)$/i };
  // the images chosen show which kind they are, unless both kinds are there or the page offers only one
  const kindOf = (files) => {
    const sil = files.some((f) => KIND_EXT.silcam.test(f.name)), hol = files.some((f) => KIND_EXT.holo.test(f.name));
    return sil && !hol ? "silcam" : hol && !sil ? "holo" : null;
  };
  function showTestSize() {
    const k = kindNow(), d = k === "silcam" ? SIL : IMG;
    $("testsize").textContent = `${d.w} × ${d.h} pixels${sizeMeasured[k] ? ", from your files" : ", assumed until you choose files"}`;
  }
  async function readImageSize() {          // the size of the first image sets what the memory estimates and tests assume
    const e = localEntries[0];
    if (!e) return;
    const kind = kindNow(), fm = await frameMsg({ local: e });
    const r = await call({ type: "probe", name: e.name, kind, ...fm.msg }, fm.transfer);
    if (!r.size) return null;
    const target = kind === "silcam" ? SIL : IMG;
    if (target.w !== r.size[0] || target.h !== r.size[1]) testImageReady = false;
    target.w = r.size[0]; target.h = r.size[1];
    sizeMeasured[kind] = true;
    showTestSize();
    derived();
    return target;
  }
  // keepResults is set only when PyOPIA is restarted for a memory test and the files already chosen are read again
  async function chooseLocal(fileList, inSubfolders = 0, keepResults = false) {
    if (busy && !keepResults) {                        // a run or test is reading the files chosen already: other files would pull them from under it
      const info = $("localinfo"), wait = "Wait for the run or test to finish before choosing other files.";
      if (!info.textContent.startsWith(wait)) info.textContent = wait + " " + info.textContent;      // above the description of the files in use
      setTimeout(() => { if (info.textContent.startsWith(wait)) info.textContent = info.textContent.slice(wait.length + 1); }, 6000);
      return;
    }
    const files = [...fileList];
    const left = inSubfolders ? ` ${inSubfolders.toLocaleString()} file${inSubfolders === 1 ? "" : "s"} in subfolders ${inSubfolders === 1 ? "was" : "were"} left out.` : "";
    const info = $("localinfo");
    if (!ready) { info.textContent = "Load PyOPIA first (the panel at the top)."; return; }
    const shown = kindOf(files);
    if (shown && shown !== kindNow() && !lockedKind) switchKind(shown);
    const zips = files.filter((f) => /\.zip$/i.test(f.name)), plain = files.filter((f) => imgExt().test(f.name));
    const what = () => (kindNow() === "silcam" ? "SilCam (.silc, .bsilc or .bmp) images" : "PGM, TIFF or PNG images");
    if (!zips.length && !plain.length) { info.textContent = `None of those are ${what()} or zip files.` + left; return; }
    info.textContent = "Reading the file list…";
    try {
      const scan = async () => (await call({ type: "scan", files: zips, kind: kindNow() })).entries;
      let found = zips.length ? await scan() : [];
      if (zips.length && !found.length && !plain.length && !lockedKind) {         // zips of the other kind of images
        switchKind(kindNow() === "silcam" ? "holo" : "silcam");
        found = await scan();
        if (!found.length) switchKind(kindNow() === "silcam" ? "holo" : "silcam");
      }
      const entries = plain.map((f) => ({ name: f.name, size: f.size, file: f }));
      for (const e of found) entries.push({ name: e.name, size: e.size, zip: { index: e.zip, member: e.member } });
      entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      localEntries = entries;
      if (entries.length) lastChoice = { files, sub: inSubfolders };
      if (entries.length && !keepResults) clearResults();           // results of other files must not stay on show beside these
      onFilesChanged();
      const mb = entries.reduce((a, e) => a + e.size, 0) / 1e6;
      const skipped = files.length - zips.length - plain.length;
      info.textContent = entries.length
        ? `${entries.length.toLocaleString()} frames (${mb.toFixed(0)} MB) from ${plain.length} file${plain.length === 1 ? "" : "s"} and ${zips.length} zip${zips.length === 1 ? "" : "s"}; first ${entries[0].name}, last ${entries[entries.length - 1].name}.${skipped ? ` ${skipped} other file${skipped === 1 ? " was" : "s were"} ignored.` : ""}${left}`
        : `No ${what()} were found in those files.` + left;
      if (entries.length) {
        const size = await readImageSize().catch(() => null);
        if (size) info.textContent += ` Images are ${size.w} × ${size.h} pixels.`;
      }
    } catch (e) { info.textContent = "Could not read those files: " + e.message; }
  }
  $("pick").addEventListener("click", () => $("picker").click());
  $("picker").addEventListener("change", () => { chooseLocal($("picker").files); });
  // a folder: the files directly in it (the browser lists those in subfolders too, and two of them could share a name, so they are left out)
  $("pickdir").addEventListener("click", () => $("dirpicker").click());
  $("dirpicker").addEventListener("change", () => {
    const all = [...$("dirpicker").files], top = all.filter((f) => (f.webkitRelativePath.match(/\//g) || []).length === 1);
    $("dirpicker").value = "";                         // so the same folder can be chosen again
    chooseLocal(top, all.length - top.length);
  });
  $("localbox").addEventListener("dragover", (e) => e.preventDefault());
  $("localbox").addEventListener("drop", (e) => { e.preventDefault(); chooseLocal(e.dataTransfer.files); });
  $("from").addEventListener("input", filesInfo);
  $("to").addEventListener("input", filesInfo);
  // ---- autosave: a checkpoint in the browser's own storage, so an interrupted run can be recovered -------------------------
  // Kept in IndexedDB (silently, no prompt). Nothing reaches your files until you press Save and confirm.
  const DB = {
    open: () => new Promise((res, rej) => {
      if (typeof indexedDB === "undefined") return rej(new Error("this browser has no IndexedDB"));
      const r = indexedDB.open("pyopia-web", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("runs");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error || new Error("could not open the storage"));
    }),
    async run(mode, fn) {
      const db = await this.open();
      return new Promise((res, rej) => {
        const tx = db.transaction("runs", mode);
        let out;
        try { out = fn(tx.objectStore("runs")); } catch (e) { db.close(); return rej(e); }
        tx.oncomplete = () => { db.close(); res(out && "result" in out ? out.result : undefined); };
        tx.onerror = tx.onabort = () => { db.close(); rej(tx.error || new Error("the storage refused the write")); };
      });
    },
    put(k, v) { return this.run("readwrite", (s) => s.put(v, k)); },
    get(k) { return this.run("readonly", (s) => s.get(k)); },
    del(k) { return this.run("readwrite", (s) => s.delete(k)); },
  };
  async function saveCheckpoint(fin, meta, complete) {
    const t = performance.now();
    await DB.put("latest", {
      v: 1, savedAt: Date.now(), complete, done: meta.done, total: meta.files, range: meta.range, settings: meta.s, planes: meta.planes,
      summary: fin.summary, zip: fin.zip, particles: fin.particles, sizes: fin.sizes, state: fin.state, localNames: meta.localNames, model: meta.model || null,
    });
    $("recovered").hidden = true;       // a newer save replaces the one offered at the top
    return { ms: Math.round(performance.now() - t), kb: Math.round(fin.zip.byteLength / 1024) };
  }
  const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  let stored = null, held = false, shownSaved = null;      // held: this page's engine holds the results on show; shownSaved: the saved run on show, if any
  async function offerRecovery() {
    try { stored = await DB.get("latest"); } catch (e) { stored = null; }
    if (!stored || !stored.summary) return;
    const s = stored.summary, today = new Date(stored.savedAt).toDateString() === new Date().toDateString();
    $("recinfo").textContent = `${stored.complete ? "Finished" : "Interrupted"} after ${stored.done} of ${stored.total} files, ${s.particles.toLocaleString()} particles ` +
      `(saved ${clock(stored.savedAt)}${today ? "" : " on " + new Date(stored.savedAt).toLocaleDateString()}).`;
    $("recovered").hidden = false;
    $("recresume").hidden = stored.complete || !stored.state;
  }
  // the suggested name of a saved file: the stem typed under About the data (pyopia-web if blank) and the range of files, read when saving
  const fileStem = () => (inputs["metadata.output_stem"].value.replace(/[\u0000-\u001f\u007f\\/:*?"<>|]/g, "").trim().replace(/[. ]+$/, "").slice(0, 100)) || "pyopia-web";
  const outputBase = (r) => `${fileStem()}-${r.a}-${r.b}`;
  $("recshow").addEventListener("click", () => {
    if (!stored) return;
    showResults({ summary: stored.summary, zip: stored.zip, particles: stored.particles, sizes: stored.sizes },
                { s: stored.settings, planes: stored.planes, files: stored.total, done: stored.done, stopped: !stored.complete, peak: null, range: stored.range, recovered: stored.savedAt, saved: stored });
  });
  $("recsave").addEventListener("click", () => {
    if (!stored) return;
    saveFile(outputBase(stored.range) + (stored.complete ? "" : "-partial") + ".zip", new Blob([stored.zip], { type: "application/zip" }), $("recmsg"));
  });
  const flatFrom = (nested) => { const o = {}; for (const f of fields) { const [a, b] = f.key.split("."); if (nested[a] && b in nested[a]) o[f.key] = nested[a][b]; } return o; };
  $("recresume").addEventListener("click", async () => {
    if (!stored || stored.complete || !stored.state || busy) return;
    if (!ready) { $("recmsg").textContent = "Load PyOPIA first (the panel at the top)."; return; }
    const have = localEntries.slice(stored.range.a - 1, stored.range.b).map((e) => e.name);      // the browser does not keep files chosen on the device: they must be chosen again
    if (JSON.stringify(have) !== JSON.stringify(stored.localNames)) {
      $("recmsg").textContent = `Choose the same ${stored.localNames.length.toLocaleString()} files again in the Files panel (the browser does not keep them), then press Resume.`;
      return;
    }
    $("recmsg").textContent = "";
    $("from").value = stored.range.a;
    $("to").value = stored.range.b;
    applySettings(flatFrom(stored.settings));
    onSettingsChange();
    await processFiles({ resume: stored });
  });
  $("recdiscard").addEventListener("click", async () => { try { await DB.del("latest"); } catch (e) { /* nothing to remove */ } stored = null; $("recovered").hidden = true; });
  async function frameMsg(f) {
    if (f.local && f.local.zip) return { msg: { zip: f.local.zip }, transfer: [] };       // the worker reads the member out of the zip
    const bytes = await f.local.file.arrayBuffer();
    return { msg: { bytes }, transfer: [bytes] };
  }

  // ---- the worker -----------------------------------------------------------------------------------------------------
  const log = (text) => { const e = $("log"); e.hidden = false; e.textContent += text + "\n"; e.scrollTop = e.scrollHeight; };
  function call(msg, transfer) {
    return new Promise((resolve, reject) => { const id = nextId++; pending.set(id, { resolve, reject }); worker.postMessage({ ...msg, id }, transfer || []); });
  }
  async function startWorker() {
    worker = new Worker(rel("analysis-worker.js"), { type: "module" });
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.type === "log") return log(m.text);
      if (m.type === "progress") return showProgress(m);
      if (m.type === "phase") return showPhase(m.text);
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      m.ok ? p.resolve(m) : p.reject(new Error(m.error));
    };
    worker.onerror = (e) => { for (const p of pending.values()) p.reject(new Error(e.message || "the worker stopped")); pending.clear(); };
  }
  // ---- download progress ----------------------------------------------------------------------------------------------------
  function showProgress(m) {
    const bar = $("bar"), mb = (v) => (v / 1e6).toFixed(1);
    bar.max = m.total;
    bar.value = m.done;
    const pct = Math.floor((100 * m.done) / m.total);
    const left = m.done >= m.total ? "done" : m.elapsed > 1.5 && m.rate > 0 ? `about ${fmtTime((m.total - m.done) / m.rate)} left` : "estimating the time left…";
    const t = `Downloading: ${pct}% (${mb(m.done)} of ${mb(m.total)} MB), ${m.rate > 0 ? (m.rate / 1e6).toFixed(1) + " MB/s, " : ""}${left}`;
    $("dlinfo").hidden = false;
    $("dlinfo").textContent = t;
  }
  function showPhase(text) {
    const steps = { start: "1 of 3: starting the Python runtime", packages: "2 of 3: unpacking the packages", pyopia: "3 of 3: importing PyOPIA" };
    if (!steps[text]) return;
    $("bar").removeAttribute("value");            // these steps have no percentage
    $("dlinfo").hidden = false;
    $("dlinfo").textContent = `Download complete. Step ${steps[text]}…`;
  }

  // ---- loading PyOPIA -------------------------------------------------------------------------------------------------
  function explain(msg) {
    if (/Content Security Policy|unsafe-eval|wasm-unsafe-eval|CompileError|WebAssembly\.(instantiate|compile)/i.test(msg)) return "This browser appears to block WebAssembly, which PyOPIA needs. (" + msg + ")";
    return msg;
  }
  function setReady(on) {
    ready = on;
    $("gated").inert = !on;
    $("gatehint").hidden = on;
    $("recresume").disabled = !on;
    $("ladder").disabled = !on;
    $("silladder").disabled = !on;
    $("process").disabled = !on;
    $("engine").open = !on;               // open while loading is the thing to do, folded away once it is done
  }
  function loadEngine() {
    if (ready) return Promise.resolve();
    if (loading) return loading;
    loading = (async () => {
      $("load").disabled = true;
      $("bar").hidden = false;
      $("log").textContent = "";
      $("enginestate").textContent = "Loading…";
      const t0 = performance.now();
      try {
        await startWorker();
        const r = await call({ type: "init" });
        init = { ...r.timings, pyodide: r.pyodide, heap_mb: r.heap, versions: r.versions };
        init.total_s = +((performance.now() - t0) / 1000).toFixed(1);
        store.set(KEYS.init, init);
        setReady(true);
        $("bar").hidden = true;
        $("dlinfo").hidden = true;
        $("stop").hidden = false;
        $("enginestate").textContent = `PyOPIA ${init.versions.pyopia} ready (loaded in ${init.total_s} s).`;
        showTimings();
        log(`Ready after ${init.total_s} s. WebAssembly memory in use: ${init.heap_mb} MB.`);
      } catch (e) {
        $("bar").hidden = true;
        $("dlinfo").hidden = true;
        $("load").disabled = false;
        $("enginestate").textContent = "Not loaded.";
        log("Could not start: " + explain(e.message));
        if (worker) { worker.terminate(); worker = null; }
        throw new Error(explain(e.message));
      } finally {
        loading = null;
        summary();
      }
    })();
    return loading;
  }
  $("load").addEventListener("click", () => { loadEngine().catch(() => {}); });
  // A test measures the engine's WebAssembly memory, which only ever grows. So a test after any earlier test or run starts with a fresh engine,
  // and the files chosen are read again (a range already set is kept).
  async function freshEngine() {
    if (!engineDirty || !ready) return;
    const choice = lastChoice, from = $("from").value, to = $("to").value;
    $("testnote").textContent = "Restarting PyOPIA so the memory reading starts from nothing…";
    if (worker) worker.terminate();
    worker = null; testImageReady = false; lastRun = null; showResumeHere(false);
    localEntries = [];
    setReady(false);
    await loadEngine();
    if (choice) {
      await chooseLocal(choice.files, choice.sub, true);
      for (const [id, v] of [["from", from], ["to", to]]) if (v && Number(v) <= localEntries.length) { $(id).value = v; $(id).dispatchEvent(new Event("input", { bubbles: true })); }
    }
    engineDirty = false;
    $("testnote").textContent = "";
  }
  $("stop").addEventListener("click", () => {
    if (busy) return;
    if (worker) worker.terminate();
    worker = null; testImageReady = false;
    lastRun = null; showResumeHere(false);
    localEntries = []; onFilesChanged(); $("localinfo").textContent = "PyOPIA was unloaded, so the files chosen on this device were released. Choose them again after loading PyOPIA.";
    setReady(false);
    $("stop").hidden = true; $("load").disabled = false;
    $("enginestate").textContent = "Not loaded.";
    store.del(KEYS.run);
    log("Unloaded. Memory released.");
  });
  const libraries = (v) => `Python ${v.python}, numpy ${v.numpy}, scipy ${v.scipy}, pandas ${v.pandas}, scikit-image ${v["scikit-image"]}`;
  function showTimings() {
    const dl = $("timings");
    dl.hidden = false;
    dl.replaceChildren();
    const v = init.versions || {};
    const rows = [["PyOPIA version", pyopiaVersion(v)], ["Libraries", libraries(v)],
                  ["Runtime start", init.runtime_s + " s"], ["Packages", init.packages_s + " s"], ["PyOPIA start-up", init.pyopia_s + " s (import " + init.import_s + " s)"],
                  ["Download", init.download_mb ? `${init.download_mb} MB in ${init.download_s} s (${(init.download_mb / Math.max(init.download_s, 0.1)).toFixed(1)} MB/s)` : "unknown"],
                  ["Total to ready", init.total_s + " s"], ["WebAssembly memory", init.heap_mb + " MB"]];
    for (const [k, v] of rows) dl.append(el("dt", k), el("dd", v));
  }

  // ---- processing -----------------------------------------------------------------------------------------------------
  let stopRequested = false;
  let lastRun = null;                   // a run stopped with "Stop after this file": the worker still holds its pipeline, so it can carry on
  const showResumeHere = (on) => { $("resumehere").hidden = !on; };
  function lock(on) { for (const id of ["process", "load", "ladder", "silladder", "clearres", "recresume", "resumehere"]) $(id).disabled = on || (id === "load" && ready) || (["ladder", "silladder", "recresume"].includes(id) && !ready); $("cancel").hidden = !on; $("cancel").disabled = false; }
  const span = (a, b) => Array.from({ length: Math.max(0, b - a) }, (_, k) => a + k);
  async function processFiles(opts) {
    if (busy) return;
    $("procerr").hidden = true;
    if (!ready) return showError("Load PyOPIA first (the panel at the top).");
    const resume = opts && opts.resume ? opts.resume : null;
    const cont = opts && opts.continueRun ? opts.continueRun : null;      // carrying on a stopped run in place
    if (!cont) lastRun = null;
    showResumeHere(false);
    $("procinfo").textContent = "";
    const { s, errors } = cont ? { s: cont.s, errors: [] } : readSettings();
    const r = cont ? cont.range : range(), allMode = s.background.mode === "all", noBg = s.background.mode === "none", centred = s.background.mode === "centred", nbg = allMode || noBg || centred ? 0 : s.background.window;
    let problem = errors[0];
    if (!problem && !r) problem = "Choose a valid range of files.";
    if (!problem && centred && r.n < 2) problem = "A centred background needs at least two files.";
    if (!problem && !allMode && !noBg && !centred && r.n <= nbg) problem = `The first ${nbg} files build the background, so choose more than ${nbg} files or a smaller background window.`;
    if (!problem && resume && r.n !== resume.total) problem = "The files selected are not those of the saved run.";
    if (problem) return showError(problem);
    const files = cont ? cont.files : selectedFiles(), silcam = s.instrument.kind === "silcam", planes = silcam ? 0 : nPlanes(s.depth), localNames = files.map((f) => f.local.name);
    const model = silcam ? (resume && resume.model) || (cont && cont.model) || modelBytes : null;       // the classifier model, kept with a saved run so it can be resumed
    let every = Math.round(s.output.autosave_every) || 0;
    $("autosave").hidden = true;
    busy = true; stopRequested = false;
    lock(true);
    $("pbar").hidden = false;
    $("pbar").removeAttribute("value");
    engineDirty = true;
    store.set(KEYS.batch, { planes, silcam, mb: silcam ? silcamMb(s) : memoryMb(s, planes) });
    let peak = cont ? cont.peak : 0;
    const track = (r) => { peak = Math.max(peak, r.heap); return r; };      // the largest WebAssembly memory seen
    try {
      $("procinfo").textContent = cont ? "Carrying on…" : resume ? "Restoring the saved run…" : "Setting up the pipeline…";
      const start = cont ? cont.done : resume ? resume.done : 0;
      if (!cont) {
        const msg = { type: "begin", names: centred ? files.map((f) => f.name) : null, settings: s, context: { page_version: build ? build.pyopia_web : null, browser: navigator.userAgent } }, transfer = [];
        if (model) { msg.model = model.slice(0); transfer.push(msg.model); }
        held = false;                                    // the engine now holds this run, not the results on show
        if (resume) {
          msg.resume = { zip: resume.zip.slice(0), state: resume.state.slice(0), rows: resume.summary.files_table, prior_seconds: resume.summary.total_seconds };
          transfer.push(msg.resume.zip, msg.resume.state);
        }
        track(await call(msg, transfer));
      }
      // the background: made from all the files, or (resuming) rebuilt from the files just before the stopping point
      const used = resume ? resume.summary.files_table.filter((r) => r.status !== "skipped").map((r) => r.index) : [];      // skipped files built nothing
      const prime = cont || noBg || centred ? [] : allMode ? span(0, files.length) : resume ? (s.background.mode === "pass" ? used.slice(0, nbg) : used.slice(-nbg)) : [];
      if (prime.length) {
        for (let k = 0; k < prime.length; k++) {
          if (stopRequested) throw new Error("Stopped while building the background, so there are no results.");
          $("pbar").max = prime.length;
          $("pbar").value = k;
          $("procinfo").textContent = `${allMode ? "Building the background from all the files" : "Rebuilding the background to resume"}: file ${k + 1} of ${prime.length}.`;
          const fm = await frameMsg(files[prime[k]]);
          await call({ type: "bgadd", name: files[prime[k]].name, ...fm.msg }, fm.transfer);
        }
        track(await call({ type: "bgdone" }));
      }
      $("pbar").max = files.length;
      $("pbar").value = start;
      const t0 = performance.now(), durs = [];
      let done = start, lastParticles = 0, staged = cont ? Math.min(files.length - 1, start - 1 + s.background.window) : -1;      // when carrying on, the neighbours ahead are already there
      for (let i = start; i < files.length; i++) {
        if (stopRequested) break;
        const t1 = performance.now();
        if (centred) {                                   // the files that may be this one's neighbours go to the engine first (those before it are already there)
          for (let j = Math.max(staged + 1, i - s.background.window); j <= Math.min(files.length - 1, i + s.background.window); j++) {
            const sm = await frameMsg(files[j]);
            await call({ type: "stage", index: j, ...sm.msg }, sm.transfer);
            staged = j;
          }
        }
        const fm = await frameMsg(files[i]);
        const out = await call({ type: "file", name: files[i].name, source: files[i].local.name, ...fm.msg }, fm.transfer);
        track(out);
        const row = out.row;
        done = i + 1;
        if (row.status === "processed") { durs.push((performance.now() - t1) / 1000); lastParticles = row.particles; }
        const recent = (durs.length > 1 ? durs.slice(1) : durs).slice(-5), avg = recent.length ? recent.reduce((a, x) => a + x, 0) / recent.length : null;
        const bgLeft = resume || cont ? 0 : Math.max(0, nbg - done), left = files.length - done;
        const eta = avg == null ? null : (left - bgLeft) * avg + bgLeft * 0.3;
        $("pbar").value = done;
        if (every > 0 && done % every === 0 && done > nbg && i < files.length - 1 && !stopRequested) {
          try {
            $("procinfo").textContent = `File ${done} of ${files.length}. Autosaving…`;
            const cp = track(await call({ type: "finish" }));
            const r2 = await saveCheckpoint(cp, { s, planes, files: files.length, done, range: r, localNames, model }, false);
            autosaveNote(`Autosaved after ${done} files at ${clock(Date.now())} (${r2.kb} KB, ${r2.ms} ms). If this page restarts, the results so far can be recovered.`);
          } catch (e) { autosaveNote("Autosave failed: " + ((e && e.message) || e)); every = 0; }
        }
        const stage = row.status === "skipped" ? `Skipped ${row.name}: ${row.reason}`
          : row.status === "background" ? `Building the background (${Math.min(done, nbg)} of ${nbg}).` : `${lastParticles} particle${lastParticles === 1 ? "" : "s"} in the last file.`;
        $("procinfo").textContent = `File ${done} of ${files.length} (${Math.floor((100 * done) / files.length)}%). ${stage} ` +
          (left === 0 ? "Finishing…" : eta == null ? "Estimating the time left…" : `About ${fmtTime(eta)} left (${avg.toFixed(1)} s per file).`) + ` ${fmtTime((performance.now() - t0) / 1000)} so far.`;
      }
      $("procinfo").textContent = "Collecting the results…";
      const fin = track(await call({ type: "finish" }));
      if (!fin.summary.processed) {
        const why = fin.summary.files_table.filter((r) => r.status === "skipped").slice(0, 3).map((r) => `${r.name}: ${r.reason}`).join(" ");
        throw new Error((stopRequested ? "Stopped before any file was analysed, so there are no results." : "No files were analysed.") + (why ? " Skipped: " + why : ""));
      }
      const meta = { s, planes, files: files.length, done, stopped: stopRequested, peak, range: r, localNames, model, resumedAt: cont ? cont.done : resume ? resume.done : null };
      showResults(fin, meta);
      remember({ ok: peak });
      if (stopRequested && done < files.length) lastRun = { s, planes, range: r, files, done, peak, model };
      else { lastRun = null; showResumeHere(false); }
      if (every > 0) {
        try { autosaveNote(`The results are also kept in this browser (${(await saveCheckpoint(fin, meta, !stopRequested)).kb} KB) until you discard them or start another run.`); }
        catch (e) { autosaveNote("Could not keep a copy in this browser: " + ((e && e.message) || e)); }
      }
      $("procinfo").textContent = (stopRequested ? `Stopped after ${done} of ${files.length} files. ` : "Done. ") + `${fmtTime((performance.now() - t0) / 1000)} in all.`;
      if (lastRun) $("procinfo").textContent += " Press Resume to carry on from here.";
    } catch (e) {
      showError("Could not finish: " + e.message);
      $("procinfo").textContent = "";
      await offerRecovery();
      if (stored && !stored.complete && stored.state) $("procerr").textContent += " The last autosave can be resumed (see the top of the page).";
    } finally {
      store.del(KEYS.batch);
      busy = false;
      $("pbar").hidden = true;
      lock(false);
      showResumeHere(!!lastRun);
    }
  }
  $("process").addEventListener("click", () => processFiles());
  $("resumehere").addEventListener("click", () => {
    if (!lastRun || busy || !ready) return;
    const c = lastRun;                                  // the run carries on with its own files and settings, so show them
    $("from").value = c.range.a;
    $("to").value = c.range.b;
    applySettings(flatFrom(c.s));
    onSettingsChange();
    processFiles({ continueRun: c });
  });
  $("cancel").addEventListener("click", () => { stopRequested = true; $("cancel").disabled = true; $("procinfo").textContent += " Stopping after this file…"; });

  // ---- results --------------------------------------------------------------------------------------------------------
  function showResults(fin, meta) {
    const s = fin.summary;
    $("results").hidden = false;
    const notes = [];
    if (meta.recovered) notes.push(`Saved run, ${clock(meta.recovered)}.`);
    if (meta.resumedAt != null) notes.push(`Resumed after file ${meta.resumedAt}.`);
    if (s.skipped) {
      const names = s.files_table.filter((r) => r.status === "skipped").slice(0, 3).map((r) => r.name).join(", ");
      notes.push(`${s.skipped} file${s.skipped === 1 ? " was" : "s were"} skipped, with the reason in the file table and in files.csv: ${names}${s.skipped > 3 ? ", and more" : ""}.`);
    }
    if (meta.stopped) notes.push(`${meta.recovered ? "Interrupted" : "Stopped early"} after ${meta.done} of ${meta.files} files, so these are partial results.`);
    $("resnote").hidden = !notes.length;
    $("resnote").textContent = notes.join(" ");
    const dl = $("sumdl");
    dl.replaceChildren();
    const mL = s.sample_volume_litres_per_image * 1000, silcam = !!(meta.s.instrument && meta.s.instrument.kind === "silcam");
    const v = s.versions || {};
    const rows = [
      ["PyOPIA", pyopiaVersion(v)],
      ["Libraries", libraries(v)],
      ["Files", `${s.files} (${s.used_for_background} built the background, ${s.processed} analysed${s.skipped ? `, ${s.skipped} skipped` : ""})`],
      ["Particles", s.particles.toLocaleString()],
      ["Particles per image", String(s.per_image)],
      ["Median volume diameter", s.median_volume_diameter_um == null ? "none found" : `${s.median_volume_diameter_um} µm`],
      ["Sample volume per image", `${mL.toFixed(2)} mL (${silcam ? meta.s.optics.path_length_mm + " mm path" : (meta.s.depth.max_z - meta.s.depth.min_z) + " mm deep"})`],
      ...(silcam ? [] : [["Depth planes", `${meta.planes}`]]),
      ...(s.class_counts ? [["Classes", Object.entries(s.class_counts).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k.replace(/_/g, " ")} ${n.toLocaleString()}`).join(", ") || "none"]] : []),
      ["Time", `${fmtTime(s.total_seconds)} (${(s.total_seconds / Math.max(1, s.files)).toFixed(1)} s per file)`],
      ["WebAssembly memory", meta.peak == null ? "not measured for recovered results" : `${meta.peak} MB`],
    ];
    for (const [k, v] of rows) dl.append(el("dt", k), el("dd", v));
    drawChart(s.size_classes);
    const ft = $("filetab").tBodies[0];
    ft.replaceChildren();
    for (const r of s.files_table) {
      const tr = el("tr");
      tr.append(el("td", r.index + 1), el("td", stem(r.name), "name"), el("td", r.status === "processed" ? "analysed" : r.status === "skipped" ? "skipped: " + r.reason : "background"), el("td", r.status === "processed" ? r.particles : ""), el("td", r.status === "skipped" ? "" : r.seconds + " s"));
      ft.append(tr);
    }
    const sel = $("imgsel");
    sel.replaceChildren();
    for (const r of s.files_table) if (r.image) { const o = el("option", `${r.index + 1}: ${stem(r.name)}`); o.value = r.index; sel.append(o); }
    held = !meta.recovered;                            // saved results are taken up by the engine when a montage or an image is asked for
    shownSaved = meta.recovered ? meta.saved : null;
    resetMontage(true, meta.recovered ? "Made from the saved run's particle images. PyOPIA must be loaded first." : "");
    const img = $("focimg");
    if (img.dataset.url) { URL.revokeObjectURL(img.dataset.url); delete img.dataset.url; }
    img.hidden = true;
    $("imgcap").textContent = sel.options.length ? "" : "No focused images were kept (see the Outputs setting).";
    $("focpanel").hidden = silcam;                     // SilCam images have no focused image
    if (sel.options.length && $("focpanel").open) showImage();
    outputs = {
      range: meta.range,
      zip: new Blob([fin.zip], { type: "application/zip" }),
      particles: new Blob([fin.particles], { type: "text/csv" }),
      sizes: new Blob([fin.sizes], { type: "text/csv" }),
    };
    $("savemsg").textContent = "";
    $("results").scrollIntoView({ behavior: "smooth", block: "start" });
  }
  // takes the results off the page, as when other files are chosen (the saved run, if any, is a separate card and stays)
  function clearResults() {
    if (outputs === null && $("results").hidden) return;
    $("results").hidden = true;
    outputs = null; held = false; shownSaved = null;
    resetMontage(false, "");
    const img = $("focimg");
    if (img.dataset.url) { URL.revokeObjectURL(img.dataset.url); delete img.dataset.url; }
    img.hidden = true;
  }
  // the size distribution as points on log-log axes, the usual way to read a particle size distribution
  let chartData = null, axisMode = local.get(AXIS_KEY) === "full" ? "full" : "decades";
  const ns = "http://www.w3.org/2000/svg";
  const svgOf = (VW, VH, label) => {
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", `0 0 ${VW} ${VH}`);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", label);
    const add = (tag, attrs, text) => { const e = document.createElementNS(ns, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (text != null) e.textContent = text; svg.append(e); return e; };
    return { svg, add };
  };
  const decade = (e) => (e >= -3 && e <= 5 ? String(Math.pow(10, e)) : `1e${e}`);
  function drawChart(sc) { chartData = sc; renderChart(); }
  function renderChart() {
    const host = $("chart");
    host.replaceChildren();
    $("chart-axis").value = axisMode;
    $("chart-save").disabled = !chartData;
    if (!chartData) return;
    if (!chartData.count.some((c) => c > 0)) { host.append(el("p", "No particles were found.", "muted")); return; }
    drawLogLog(chartData, host);
  }
  // the edges of PyOPIA's size classes; a results record from before they were kept gets them from PyOPIA's own proportions
  const classEdges = (sc) => sc.edges_um || [...sc.mid_um.map((m) => m * 0.91), sc.mid_um[sc.mid_um.length - 1] * 0.91 * (sc.mid_um[1] / sc.mid_um[0])];
  function drawLogLog(sc, host) {
    const pts = sc.mid_um.map((x, i) => ({ x, y: sc.per_um_per_litre[i], i })).filter((p) => p.x > 0 && p.y > 0 && Number.isFinite(p.y));
    const edges = classEdges(sc);
    const span = (vals) => {          // whole decades around the values, at least one decade wide
      const a = Math.floor(Math.log10(Math.min(...vals))), b = Math.ceil(Math.log10(Math.max(...vals)));
      return [a, b === a ? a + 1 : b];
    };
    // "full": the axis runs from the first size class edge to the last, the same for every run. "decades": whole decades around the data.
    const [x0, x1] = axisMode === "full" ? [Math.log10(edges[0]), Math.log10(edges[edges.length - 1])] : span(pts.map((p) => p.x));
    const [y0, y1] = span(pts.map((p) => p.y));
    const VW = 340, VH = 210, L = 44, R = 10, T = 10, B = 36;
    const X = (v) => L + ((Math.log10(v) - x0) / (x1 - x0)) * (VW - L - R), Y = (v) => VH - B - ((Math.log10(v) - y0) / (y1 - y0)) * (VH - B - T);
    const { svg, add } = svgOf(VW, VH, `Log-log plot of the number of particles per micrometre per litre against size, ${pts.length} size classes from ${pts[0].x.toPrecision(3)} to ${pts[pts.length - 1].x.toPrecision(3)} micrometres`);
    // a line at every decade, and for a narrow range lines at 2 to 9 times each decade too, labelled at 2 and 5, so the scale can be read
    const inX = (v) => Math.log10(v) >= x0 - 1e-9 && Math.log10(v) <= x1 + 1e-9, narrow = x1 - x0 <= 2;
    for (let e = Math.floor(x0); e <= Math.ceil(x1); e++) {
      if (inX(10 ** e)) {
        add("line", { x1: X(10 ** e), y1: T, x2: X(10 ** e), y2: VH - B });
        add("text", { x: X(10 ** e), y: VH - B + 13, "text-anchor": "middle" }, decade(e));
      }
      if (narrow) for (let m = 2; m <= 9; m++) {
        const v = m * 10 ** e;
        if (!inX(v)) continue;
        add("line", { class: "minor", x1: X(v), y1: T, x2: X(v), y2: VH - B });
        if (m === 2 || m === 5) add("text", { x: X(v), y: VH - B + 13, "text-anchor": "middle" }, String(+v.toPrecision(2)));
      }
    }
    for (let e = y0; e <= y1; e++) {
      add("line", { x1: L, y1: Y(10 ** e), x2: VW - R, y2: Y(10 ** e) });
      add("text", { x: L - 4, y: Y(10 ** e) + 3, "text-anchor": "end" }, decade(e));
      if (e < y1 && y1 - y0 <= 2) for (let m = 2; m <= 9; m++) add("line", { class: "minor", x1: L, y1: Y(m * 10 ** e), x2: VW - R, y2: Y(m * 10 ** e) });
    }
    let path = "";
    pts.forEach((p, k) => { path += `${k && pts[k - 1].i === p.i - 1 ? "L" : "M"}${X(p.x).toFixed(1)} ${Y(p.y).toFixed(1)}`; });      // joined only across neighbouring classes
    add("path", { class: "ln", d: path });
    for (const p of pts) add("circle", { class: "pt", cx: X(p.x).toFixed(1), cy: Y(p.y).toFixed(1), r: 2.5 });
    add("text", { x: L + (VW - L - R) / 2, y: VH - 4, "text-anchor": "middle" }, "particle size (µm, equivalent diameter)");
    add("text", { x: 9, y: T + (VH - B - T) / 2, "text-anchor": "middle", transform: `rotate(-90 9 ${T + (VH - B - T) / 2})` }, "particles per µm per litre");
    host.append(svg);
  }
  // the plot as a stand-alone SVG on a white page, with plain colours instead of the page's theme
  function plotSvg() {
    const shown = $("chart").querySelector("svg");
    if (!shown) return null;
    const c = shown.cloneNode(true), [, , w, h] = shown.getAttribute("viewBox").split(" ").map(Number);
    const DATA = "#1a5fb4", GRID = "#cfcfcf", INK = "#444444";
    c.setAttribute("xmlns", ns);
    c.setAttribute("width", String(w * 2));
    c.setAttribute("height", String(h * 2));
    const paint = (selector, attrs) => c.querySelectorAll(selector).forEach((e) => { for (const k in attrs) e.setAttribute(k, attrs[k]); });
    paint("line", { stroke: GRID, "stroke-width": "1" });
    paint("line.minor", { "stroke-width": "0.5", opacity: "0.6" });
    paint("circle.pt", { fill: DATA });
    paint("path.ln", { fill: "none", stroke: DATA, "stroke-width": "1.5" });
    paint("text", { fill: INK, "font-size": "9", "font-family": "sans-serif" });
    const bg = document.createElementNS(ns, "rect");
    for (const [k, v] of Object.entries({ x: 0, y: 0, width: w, height: h, fill: "#ffffff" })) bg.setAttribute(k, String(v));
    const title = document.createElementNS(ns, "title");
    title.textContent = shown.getAttribute("aria-label");
    c.prepend(title, bg);
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(c) + "\n";
  }
  $("chart-save").addEventListener("click", () => {
    const svg = plotSvg();
    if (svg) saveFile(`${outputs ? outputBase(outputs.range) : fileStem()}-size-distribution.svg`, new Blob([svg], { type: "image/svg+xml" }), $("chartmsg"));
  });
  $("chart-axis").addEventListener("change", () => { axisMode = $("chart-axis").value === "full" ? "full" : "decades"; local.set(AXIS_KEY, axisMode); renderChart(); });
  // ---- the classifier model, chosen on the page and kept in memory: it goes to the engine at the start of a run and is saved with a saved run -----
  let modelBytes = null, modelName = "";
  function clearModel(text) {
    modelBytes = null;
    modelName = "";
    $("modelclear").hidden = true;
    $("modelinfo").textContent = text || "";
  }
  async function checkModel() {
    try {
      const r = await call({ type: "model", model: modelBytes.slice(0) });
      $("modelinfo").textContent = `${modelName}: ${r.info.classes.length} classes (${r.info.classes.join(", ")}), images of ${r.info.size} pixels, SHA-256 ${r.info.sha256.slice(0, 12)}…`;
    } catch (e) { clearModel(`${modelName} cannot be used: ${e.message}`); }
  }
  $("modelpick").addEventListener("click", () => $("modelfile").click());
  $("modelfile").addEventListener("change", async () => {
    const f = $("modelfile").files[0];
    $("modelfile").value = "";
    if (!f) return;
    if (f.size > 64 * 1024 * 1024) { clearModel("That file is larger than the 64 MB this page reads."); return; }
    modelBytes = await f.arrayBuffer();
    modelName = f.name;
    $("modelclear").hidden = false;
    if (ready) await checkModel(); else $("modelinfo").textContent = `${f.name} (${Math.round(f.size / 1024)} KB). It is checked when the run starts.`;
  });
  $("modelclear").addEventListener("click", () => clearModel(""));
  // ---- the montage: PyOPIA's packing of the particle images, made from the run held by this page ----------------------------------
  let montageUrl = null, montageBlob = null;
  function resetMontage(available, why) {
    if (montageUrl) URL.revokeObjectURL(montageUrl);
    montageUrl = montageBlob = null;
    $("montimg").hidden = true;
    $("mont-save").hidden = true;
    $("mont-make").disabled = !available;
    $("montcap").textContent = why || "";
    $("montmsg").textContent = "";
  }
  // a circular montage tries every particle and has a relative scale, a square one has a number of particles
  function montageControls() {
    const circular = $("mont-layout").value === "circular";
    $("mont-count").disabled = circular;
    $("mont-relscale").disabled = !circular;
  }
  $("mont-layout").addEventListener("change", montageControls);
  montageControls();
  // saved results shown after a reload are not in the engine: it takes up the saved run first, as a resume does, so its images can be used
  async function takeUpSaved() {
    if (held) return true;
    if (!shownSaved) return false;
    if (!ready) throw new Error("Load PyOPIA first (the panel at the top).");
    if (busy) throw new Error("Wait for the run to finish.");
    const st = shownSaved;
    const msg = { type: "begin", settings: st.settings, context: { page_version: build ? build.pyopia_web : null, browser: navigator.userAgent },
                  resume: { zip: st.zip.slice(0), state: (st.state || new ArrayBuffer(0)).slice(0), rows: st.summary.files_table, prior_seconds: st.summary.total_seconds } };
    const moved = [msg.resume.zip, msg.resume.state];
    if (st.model) { msg.model = st.model.slice(0); moved.push(msg.model); }
    await call(msg, moved);
    held = true;
    return true;
  }
  $("mont-make").addEventListener("click", async () => {
    const circular = $("mont-layout").value === "circular";
    const count = Math.round(Number($("mont-count").value)), rel = Number($("mont-relscale").value);
    if (!circular && !(count >= 1 && count <= 5000)) { $("montcap").textContent = "Particles must be a whole number from 1 to 5000."; return; }
    if (circular && !(rel >= 0.05 && rel <= 1)) { $("montcap").textContent = "Relative scale must be a number from 0.05 to 1."; return; }
    const btn = $("mont-make");
    btn.disabled = true;
    $("montcap").textContent = "Making the montage…";
    try {
      await takeUpSaved();
      const r = await call({ type: "montage", size: Number($("mont-size").value), count: circular ? 1 : count, enhance: $("mont-enhance").checked, layout: $("mont-layout").value, relScale: circular ? rel : 1 });
      if (!r.info) { resetMontage(true, "There are no particle images to show yet. A run saved by an older version of this page did not keep them."); return; }
      resetMontage(true, "");
      montageBlob = new Blob([r.png], { type: "image/png" });
      montageUrl = URL.createObjectURL(montageBlob);
      $("montimg").src = montageUrl;
      $("montimg").hidden = false;
      $("mont-save").hidden = false;
      const i = r.info, bar = i.scale_um >= 1000 ? i.scale_um / 1000 + " mm" : i.scale_um + " µm";
      $("montcap").textContent = (i.layout === "square" ? `Square layout: ${i.attempted} of ${i.available} particles tried` : `Circular layout, largest first: all ${i.available} particles tried at relative scale ${i.rel_scale}`) +
        `, at the camera's own pixel size (scale bar ${bar}). Particles that do not fit are left out. Placement is random but fixed, so the same results give the same montage.`;
    } catch (e) { resetMontage(true, e.message.startsWith("Load PyOPIA") || e.message.startsWith("Wait") ? e.message : "Could not make the montage: " + e.message); } finally { btn.disabled = false; }
  });
  $("mont-save").addEventListener("click", () => montageBlob && saveFile(`${outputs ? outputBase(outputs.range) : fileStem()}-montage.png`, montageBlob, $("montmsg")));
  // ---- the focused image of one file, closed until it is opened; saved results take the engine up first, as for a montage -------------
  async function showImage() {
    const i = Number($("imgsel").value);
    try {
      await takeUpSaved();
      const r = await call({ type: "image", index: i, enhance: $("foc-enhance").checked });
      const url = URL.createObjectURL(new Blob([r.png], { type: "image/png" }));
      const img = $("focimg");
      if (img.dataset.url) URL.revokeObjectURL(img.dataset.url);
      img.dataset.url = url;
      img.src = url;
      img.hidden = false;
      $("imgcap").textContent = "Particles brought into focus at their own depths; the background is white.";
    } catch (e) { $("imgcap").textContent = e.message.startsWith("Load PyOPIA") || e.message.startsWith("Wait") ? e.message : "Could not load the image: " + e.message; }
  }
  $("focpanel").addEventListener("toggle", () => { if ($("focpanel").open && $("imgsel").options.length && !$("focimg").dataset.url) showImage(); });
  $("foc-enhance").addEventListener("change", () => { if ($("imgsel").options.length && $("focpanel").open) showImage(); });
  $("imgsel").addEventListener("change", showImage);

  // ---- saving ---------------------------------------------------------------------------------------------------------
  // Where the browser can ask where to save (a save dialog opened from the button), it does, with the name suggested; elsewhere the file downloads
  // under that name, to wherever the browser keeps downloads.
  const FILE_TYPES = { zip: ["application/zip", "Zip file"], csv: ["text/csv", "Comma-separated values"], svg: ["image/svg+xml", "SVG image"], png: ["image/png", "PNG image"] };
  async function saveFile(name, blob, where) {
    const say = (t) => { (where || $("savemsg")).textContent = t; };
    const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase(), type = FILE_TYPES[ext];
    if (window.showSaveFilePicker && type) {
      try {
        const handle = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: type[1], accept: { [type[0]]: ["." + ext] } }] });
        const out = await handle.createWritable();
        await out.write(blob);
        await out.close();
        return say(`Saved ${handle.name}.`);
      } catch (e) {
        if (e && e.name === "AbortError") return say("Not saved: the save dialog was closed.");
        // any other failure (a browser that will not open the dialog): download instead
      }
    }
    const url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    say(`Downloaded ${name}.`);
  }
  $("saveall").addEventListener("click", () => outputs && saveFile(outputBase(outputs.range) + ".zip", outputs.zip));
  $("savepart").addEventListener("click", () => outputs && saveFile(outputBase(outputs.range) + "-particles.csv", outputs.particles));
  $("savesize").addEventListener("click", () => outputs && saveFile(outputBase(outputs.range) + "-size-distribution.csv", outputs.sizes));

  // ---- the memory test ------------------------------------------------------------------------------------------------
  let testImageReady = false;
  async function ensureTestImage() {
    if (testImageReady) return;
    await call({ type: "test_image", width: IMG.w, height: IMG.h });
    testImageReady = true;
  }
  function addRow(r) {
    $("ladtab").hidden = false;
    const tr = el("tr");
    const cells = [r.planes, r.stack_mb ? r.stack_mb + " MB" : "", r.heap ? r.heap + " MB" : "", r.per_plane_ms ? r.per_plane_ms + " ms" : "",
                   r.t_focus != null ? r.t_focus + " s" : "", r.total_s != null ? r.total_s + " s" : "", r.particles != null ? r.particles : ""];
    for (const c of cells) tr.append(el("td", c));
    tr.append(el("td", r.status === "ok" ? "fits" : r.status === "running" ? "running…" : r.status, r.status === "ok" ? "ok" : r.status === "running" ? "run" : "bad"));
    $("ladtab").tBodies[0].append(tr);
    return tr;
  }
  function addSilRow(r) {
    $("siltab").hidden = false;
    const tr = el("tr");
    for (const c of [r.window, r.heap ? r.heap + " MB" : "", r.seconds != null ? r.seconds + " s" : "", r.particles != null ? r.particles : ""]) tr.append(el("td", c));
    tr.append(el("td", r.status === "ok" ? "fits" : r.status === "running" ? "running…" : r.status, r.status === "ok" ? "ok" : r.status === "running" ? "run" : "bad"));
    $("siltab").tBodies[0].append(tr);
    return tr;
  }
  function redrawLadder() {
    const holo = results.filter((r) => r.kind !== "silcam"), sil = results.filter((r) => r.kind === "silcam");
    $("ladtab").tBodies[0].replaceChildren();
    $("ladtab").hidden = !holo.length;
    for (const r of holo) addRow(r);
    $("siltab").tBodies[0].replaceChildren();
    $("siltab").hidden = !sil.length;
    for (const r of sil) addSilRow(r);
  }
  const setTestBusy = (on) => { busy = on; $("ladder").disabled = $("silladder").disabled = $("clearres").disabled = $("process").disabled = on; };
  $("ladder").addEventListener("click", async () => {
    if (!ready || busy) return;
    setTestBusy(true);
    try { await freshEngine(); setTestBusy(true); await ensureTestImage(); engineDirty = true; }
    catch (e) { setTestBusy(false); return notice("Could not prepare the test hologram: " + e.message); }
    const rungs = [...document.querySelectorAll("#rungs input:checked, #rungs2 input:checked")].map((i) => +i.value).sort((a, b) => a - b);
    for (const n of rungs) {
      store.set(KEYS.run, { planes: n, t: Date.now() });      // still here after a restart means this size did not finish
      const row = addRow({ planes: n, status: "running" });
      const record = (rec) => { results.push(rec); store.set(KEYS.res, results); row.remove(); addRow(rec); };
      try {
        const r = await call({ type: "run", n, dtype: curDtype() }), x = r.result;
        remember({ ok: r.heap });
        record({ planes: x.planes, stack_mb: x.stack_mb, heap: r.heap, per_plane_ms: x.per_plane_ms, t_focus: x.t_focus, total_s: +(x.t_reconstruct + x.t_focus).toFixed(2),
                 particles: x.particles, stack_sum: x.stack_sum, imc_sum: x.imc_sum, status: "ok" });
      } catch (e) {
        record({ planes: n, status: "failed: " + e.message.slice(0, 80) });
        if (/memory|too big|alloc/i.test(e.message)) remember({ fail: Math.round(stackMb(n)) });
        break;
      }
    }
    store.del(KEYS.run);
    setTestBusy(false);
    summary();
  });
  $("silladder").addEventListener("click", async () => {
    if (!ready || busy) return;
    setTestBusy(true);
    try { await freshEngine(); setTestBusy(true); engineDirty = true; } catch (e) { setTestBusy(false); return notice("Could not restart PyOPIA: " + e.message); }
    const rungs = [...document.querySelectorAll("#silrungs input:checked, #silrungs2 input:checked")].map((i) => +i.value).sort((a, b) => a - b);
    const { s } = readSettings();
    for (const n of rungs) {
      store.set(KEYS.run, { silcam: true, window: n, t: Date.now() });      // still here after a restart means this size did not finish
      const row = addSilRow({ window: n, status: "running" });
      const record = (rec) => { results.push(rec); store.set(KEYS.res, results); row.remove(); addSilRow(rec); };
      try {
        const r = await call({ type: "silcam_test", width: SIL.w, height: SIL.h, window: n, settings: s }), x = r.result;
        remember({ ok: r.heap });
        record({ kind: "silcam", window: n, heap: r.heap, seconds: x.seconds, particles: x.particles, w: SIL.w, h: SIL.h, status: "ok" });
      } catch (e) {
        record({ kind: "silcam", window: n, status: "failed: " + e.message.slice(0, 80) });
        if (/memory|too big|alloc/i.test(e.message)) remember({ fail: silcamMb({ background: { mode: "accurate", window: n } }) });
        break;
      }
    }
    store.del(KEYS.run);
    setTestBusy(false);
    summary();
  });
  $("clearres").addEventListener("click", () => {
    if (busy) return;
    results = [];
    store.del(KEYS.res);
    store.del(KEYS.run);
    local.del(MEMORY_KEY);
    showDevice();
    if (!ready) { init = null; store.del(KEYS.init); }      // load details of an earlier visit go too; a loaded page keeps its own
    redrawLadder();
    notice("");
    summary();
  });
  function summary() {
    const L = ["pyopia-web: PyOPIA in the browser", new Date().toISOString(), "Browser: " + engine(), browserInfo()];
    if (build) L.push(`Page version ${build.pyopia_web}`);
    const d = device();
    if (d.ok != null || d.fail != null) L.push(`Remembered for this browser: ${deviceText(d)}`);
    const earlier = ready ? "" : " (loaded earlier in this tab)";
    if (init && init.download_mb) L.push(`Download: ${init.download_mb} MB in ${init.download_s} s` + earlier);
    if (init && init.versions) L.push(`PyOPIA ${pyopiaVersion(init.versions)}; ${libraries(init.versions)}`);
    if (init) L.push(`Load: Pyodide ${init.pyodide}; runtime ${init.runtime_s} s, packages ${init.packages_s} s, PyOPIA ${init.pyopia_s} s; total ${init.total_s} s; heap ${init.heap_mb} MB`);
    for (const r of results.filter((x) => x.kind === "silcam")) L.push(`SilCam, ${r.window} background files${r.w ? ` (${r.w} x ${r.h})` : ""}: ${r.status}` + (r.status === "ok" ? `; heap ${r.heap} MB, ${r.seconds} s, ${r.particles} particles` : ""));
    for (const r of results.filter((x) => x.kind !== "silcam")) L.push(`${r.planes} planes: ${r.status}` + (r.status === "ok" ? `; stack ${r.stack_mb} MB, heap ${r.heap} MB, ${r.per_plane_ms} ms/plane, focus ${r.t_focus} s, total ${r.total_s} s, ${r.particles} particles; input sum ${r.imc_sum != null ? r.imc_sum.toPrecision(12) : "?"}, stack sum ${r.stack_sum != null ? r.stack_sum.toPrecision(12) : "?"}` : ""));
    $("summary").value = L.join("\n");
  }
  $("copy").addEventListener("click", async () => {
    const ta = $("summary");
    try { await navigator.clipboard.writeText(ta.value); $("copy").textContent = "Copied"; setTimeout(() => { $("copy").textContent = "Copy"; }, 1500); }
    catch (e) { ta.focus(); ta.select(); }
  });

  // ---- start: after a restart, say what happened to the last run -----------------------------------------------------------
  const prev = store.get(KEYS.run), saved = store.get(KEYS.res), prevBatch = store.get(KEYS.batch);
  init = store.get(KEYS.init);
  if (saved && saved.length) { results = saved; redrawLadder(); }
  if (prev) {
    results.push(prev.silcam ? { kind: "silcam", window: prev.window, status: "did not finish" } : { planes: prev.planes, status: "did not finish" });
    store.set(KEYS.res, results);
    store.del(KEYS.run);
    remember({ fail: prev.silcam ? silcamMb({ background: { mode: "accurate", window: prev.window } }) : Math.round(stackMb(prev.planes)) });
    redrawLadder();
    notice(`The page restarted while ${prev.silcam ? `testing a background of ${prev.window} SilCam images` : `reconstructing ${prev.planes} planes`}. That usually means the browser ran out of memory at that size. It may also mean the tab was closed or the screen locked mid-run.`);
  }
  if (prevBatch) {
    store.del(KEYS.batch);
    if (prevBatch.mb) remember({ fail: prevBatch.mb });
    notice(`The page restarted while processing ${prevBatch.silcam ? "SilCam images" : `files with ${prevBatch.planes} depth planes`}. That usually means the browser ran out of memory. Try ${prevBatch.silcam ? "a smaller background window" : "fewer planes (a larger step or a shallower volume)"}. Results up to the last autosave are offered at the top of the page.`);
  }
  setReady(false);
  showTestSize();
  showDevice();
  summary();
  onFilesChanged();
  loadProfiles();
  offerRecovery();
})();
