// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
// Shared code for the browser tests: a static server for the built site, a page that records errors and origins, steps a user takes,
// and a reader for the results zip. See tests/browser/README.md.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import zlib from "node:zlib";
import { createRequire } from "node:module";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..");
export const SITE = path.resolve(process.env.SITE_ROOT || path.join(ROOT, "dist"));
export const DATA = path.resolve(process.env.TESTDATA || path.join(ROOT, "testdata"));
export const manifest = () => JSON.parse(fs.readFileSync(path.join(DATA, "manifest.json"), "utf8"));
export const frames = () => manifest().frames.map((n) => path.join(DATA, "frames", n));
export const variant = (name) => path.join(DATA, "variants", name);
export const FIXTURES = path.join(ROOT, "tests", "browser", "fixtures");
export const golden = (scenario, name) => fs.readFileSync(path.join(DATA, "golden", scenario, name));
export const goldenCounts = (scenario) => JSON.parse(golden(scenario, "counts.json").toString());
export const { chromium } = createRequire(import.meta.url)("playwright");

const TYPES = { ".json": "application/json", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".html": "text/html", ".wasm": "application/wasm", ".zip": "application/zip", ".svg": "image/svg+xml" };

/** Serve the built site on a free port, with the caching header GitHub Pages sends. Files in `overlay`, if given, are served in preference. */
export function serve(root = SITE, overlay = null) {
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(req.url.split("?")[0]).replace(/\/$/, "/index.html");
    const over = overlay && path.join(overlay, rel);
    const file = over && fs.existsSync(over) ? over : path.join(root, rel);
    if (!file.startsWith(root) && !(overlay && file.startsWith(overlay))) { res.statusCode = 403; return res.end(); }
    fs.readFile(file, (err, data) => {
      if (err) { res.statusCode = 404; return res.end(); }
      res.setHeader("Content-Type", TYPES[path.extname(file)] || "application/octet-stream");
      res.setHeader("Cache-Control", "max-age=600");
      res.end(data);
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ url: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() })));
}

const opened = [];                                  // the contexts of the pages a test has opened, closed when it ends (see closePages)

/** Close the pages a test opened. Each holds the engine's memory, over 2 GB for SilCam images, so a file of tests that kept them all would run a small machine out. */
export async function closePages() {
  for (const context of opened.splice(0)) await context.close().catch(() => {});
}

/** A new page on the site that records console errors, uncaught errors and every origin it contacts. */
export async function openPage(browser, url, { width = 390 } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, acceptDownloads: true });
  opened.push(context);
  await context.addInitScript(() => { delete window.showSaveFilePicker; });        // headless Chromium has a save dialog that no test can answer: files download unless a test brings its own
  const page = await context.newPage();
  const seen = { errors: [], origins: new Set() };
  page.on("pageerror", (e) => seen.errors.push("uncaught: " + e.message));
  page.on("console", (m) => { if (m.type() === "error") seen.errors.push("console: " + m.text().slice(0, 300)); });
  page.on("request", (r) => seen.origins.add(new URL(r.url()).origin));
  await page.goto(url);
  return { page, context, seen, own: new URL(url).origin };
}

export function assertClean({ seen, own }) {
  assert.deepEqual(seen.errors, [], "the page logged errors");
  assert.deepEqual([...seen.origins], [own], "the page contacted another origin");
}

export async function loadEngine(page) {
  await page.click("#load");
  await page.waitForFunction(() => /ready/.test(document.getElementById("enginestate").textContent), null, { timeout: 240000 });
}

/** Set settings by their dotted names, as the form shows them. */
export async function setSettings(page, values) {
  await page.evaluate((v) => {
    for (const [key, value] of Object.entries(v)) {
      const el = document.getElementById("set-" + key.replace(".", "-"));
      if (el.type === "checkbox") el.checked = !!value; else el.value = String(value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }, values);
}

export async function setRange(page, from, to) {
  await page.evaluate(([a, b]) => {
    for (const [id, v] of [["from", a], ["to", b]]) { const el = document.getElementById(id); el.value = String(v); el.dispatchEvent(new Event("input", { bubbles: true })); }
  }, [from, to]);
}

/** Choose files (paths) and wait for the page to list them. */
export async function chooseFiles(page, files, count) {
  await page.setInputFiles("#picker", files);
  await page.waitForFunction((n) => new RegExp(`^${n.toLocaleString()} frames`).test(document.getElementById("localinfo").textContent), count, { timeout: 120000 });
}

const FINISHED = () => /^(Done|Stopped)/.test(document.getElementById("procinfo").textContent) || !document.getElementById("procerr").hidden;

/** Press Process and wait until the run finishes, with or without an error. Returns the error text, or "". */
export async function processFiles(page, { timeout = 420000 } = {}) {
  await page.click("#process");
  return waitForRun(page, timeout);
}

export async function waitForRun(page, timeout = 420000) {
  await page.waitForFunction(FINISHED, null, { timeout });
  return page.evaluate(() => (document.getElementById("procerr").hidden ? "" : document.getElementById("procerr").textContent));
}

/** Press Save everything and return the zip as a map of member name to bytes. */
export async function saveZip(page) {
  const [download] = await Promise.all([page.waitForEvent("download"), page.click("#saveall")]);
  return readZip(fs.readFileSync(await download.path()));
}

/** Read a zip (stored or deflated) into a Map of name to Buffer. */
export function readZip(buf) {
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  assert.ok(end >= 0, "not a zip file");
  const out = new Map();
  let pos = buf.readUInt32LE(end + 16);
  for (let i = 0, n = buf.readUInt16LE(end + 10); i < n; i++) {
    const method = buf.readUInt16LE(pos + 10), size = buf.readUInt32LE(pos + 20), nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30), commentLen = buf.readUInt16LE(pos + 32), local = buf.readUInt32LE(pos + 42);
    const name = buf.toString("utf8", pos + 46, pos + 46 + nameLen);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + size);
    out.set(name, method === 0 ? Buffer.from(raw) : zlib.inflateRawSync(raw));
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** files.csv without its timings column, which differ from run to run. */
export function withoutSeconds(csv) {
  return csv.toString().trim().split("\n").map((line) => line.split(",").slice(0, -1).join(",")).join("\n");
}

/** Assert the results zip holds exactly what the native run gave for a scenario. */
export function assertMatchesGolden(zip, scenario) {
  for (const name of ["particles.csv", "size_distribution.csv"]) assert.equal(zip.get(name).toString(), golden(scenario, name).toString(), `${name} differs from the native run`);
  assert.equal(withoutSeconds(zip.get("files.csv")), withoutSeconds(golden(scenario, "files.csv")), "files.csv differs from the native run");
  const wanted = fs.readdirSync(path.join(DATA, "golden", scenario, "focused")).map((n) => "focused/" + n).sort();
  assert.deepEqual([...zip.keys()].filter((n) => n.startsWith("focused/")).sort(), wanted, "the focused images are not the native run's");
  for (const name of wanted) assert.ok(zip.get(name).equals(golden(scenario, name)), `${name} differs from the native run`);
  const rois = fs.readdirSync(path.join(DATA, "golden", scenario, "rois")).map((n) => "rois/" + n).sort();
  assert.ok(rois.length > 0, "the native run kept particle images");
  assert.deepEqual([...zip.keys()].filter((n) => n.startsWith("rois/")).sort(), rois, "the particle image files are not the native run's");
}

// processing.json names the software and the pipeline behind the numbers: one session per page load that worked on the run
export function assertProcessingRecord(zip, sessions) {
  const rec = JSON.parse(zip.get("processing.json"));
  assert.equal(rec.format, 1);
  assert.equal(rec.sessions.length, sessions, "one entry for each session of the run");
  for (const s of rec.sessions) {
    assert.match(s.started_utc, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    assert.equal(s.environment.pyodide, "314.0.7");
    assert.equal(s.environment.python, "3.14.2");
    assert.equal(s.environment.platform, "emscripten");
    for (const name of ["pyopia-nst", "numpy", "scipy", "pandas", "scikit-image", "xarray"]) assert.match(s.environment.packages[name], /^\d/, `${name} version`);
    assert.equal(s.environment.packages["pyopia-nst"], "2.20.0.6");
    assert.equal(s.environment.packages.pyopia, undefined, "only one distribution provides the pyopia package");
    assert.match(s.browser, /Chrome/);
  }
  assert.equal(rec.pyopia_pipeline.steps.initial.pipeline_class, "pyopia.instrument.holo.Initial");
  assert.match(rec.pyopia_pipeline.general.raw_files, /^<work>\//);
  assert.equal(rec.pyopia_pipeline.steps.initial.stepZ, JSON.parse(zip.get("settings.json")).depth.step_z);
}

export const text = (page, selector) => page.evaluate((s) => document.querySelector(s).textContent.replace(/\s+/g, " ").trim(), selector);
