// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
import test, { before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  chromium, serve, openPage, closePages, assertClean, loadEngine, setSettings, chooseFiles, processFiles, saveZip, assertMatchesGolden, waitForRun,
  manifest, goldenCounts, golden, text, DATA,
} from "./helpers.mjs";

let site, browser;
before(async () => { site = await serve(); browser = await chromium.launch(); });
after(async () => { await browser.close(); site.close(); });
afterEach(closePages);                                    // a finished test frees its pages and their memory

const silcamDir = () => path.join(DATA, "silcam");
const images = () => manifest().silcam.images.map((n) => path.join(silcamDir(), n));
const model = () => path.join(silcamDir(), "classifier.keras");

async function silcamPage() {
  const p = await openPage(browser, site.url);
  await loadEngine(p.page);
  await setSettings(p.page, { "instrument.kind": "silcam", "output.autosave_every": 2 });
  await p.page.evaluate(() => { document.getElementById("settings").open = true; });
  return p;
}
const useModel = async (page, file) => {
  await page.setInputFiles("#modelfile", file);
  await page.waitForFunction(() => /classes|cannot be used/.test(document.getElementById("modelinfo").textContent), null, { timeout: 60000 });
};

test("choosing SilCam images shows their settings and file types, and hides the hologram settings", { timeout: 300000 }, async () => {
  const p = await openPage(browser, site.url);
  const { page } = p;
  const shown = (key) => page.evaluate((k) => !document.getElementById("set-" + k.replace(".", "-")).closest("label").hidden, key);
  assert.equal(await shown("depth.step_z"), true);
  assert.equal(await page.evaluate(() => document.getElementById("classbox").hidden), true, "no classifier for holograms");
  assert.match(await page.evaluate(() => document.getElementById("picker").accept), /\.pgm/);
  await setSettings(page, { "instrument.kind": "silcam" });
  assert.equal(await shown("depth.step_z"), false);
  assert.equal(await shown("optics.wavelength_nm"), false);
  assert.equal(await shown("optics.path_length_mm"), true);
  assert.equal(await page.evaluate(() => document.getElementById("classbox").hidden), false);
  assert.equal(await page.evaluate(() => document.getElementById("memtest").hidden), false, "Clear results, which forgets the memory record, stays in reach");
  assert.match(await page.evaluate(() => document.getElementById("picker").accept), /\.silc,\.bsilc,\.bmp/);
  // the defaults that differ for SilCam images, and a memory figure for them
  const v = (k) => page.evaluate((id) => document.getElementById(id).value, "set-" + k.replace(".", "-"));
  assert.deepEqual([await v("optics.pixel_um"), await v("segment.threshold"), await v("optics.path_length_mm")], ["28", "0.85", "40"]);
  assert.equal(await page.evaluate(() => document.getElementById("set-background-divide").checked), true);
  assert.match(await text(page, "#derived"), /^About [\d,]+ MB of memory for 2464 x 2056 images\./);
  await setSettings(page, { "instrument.kind": "holo" });
  assert.deepEqual([await v("optics.pixel_um"), await v("segment.threshold")], ["4.4", "0.97"]);
  assert.equal(await shown("depth.step_z"), true);
  assertClean(p);
});

test("SilCam images give the native run's results with the classifier chosen on the page", { timeout: 600000 }, async () => {
  const p = await silcamPage();
  const { page } = p;
  await useModel(page, model());
  assert.match(await text(page, "#modelinfo"), /7 classes \(bubble, copepod, diatom_chain, faecal_pellets, oil, oily_gas, other\).*SHA-256 fecf334a0a2f/);
  await chooseFiles(page, images(), images().length);
  assert.equal(await processFiles(page), "");
  const zip = await saveZip(page);
  assertMatchesGolden(zip, "silcam");
  assert.equal(zip.get("particles.csv").toString(), golden("silcam", "particles.csv").toString(), "the particle table and its class probabilities are the native run's");
  const expected = goldenCounts("silcam");
  const summary = await text(page, "#sumdl");
  assert.equal(+/Particles(\d+)/.exec(summary)[1], expected.particles);
  for (const [name, n] of Object.entries(expected.class_counts)) if (n > 0) assert.ok(summary.includes(`${name.replace(/_/g, " ")} ${n}`), `the summary counts ${n} ${name}`);
  assert.ok(!/Depth planes/.test(summary) && /40 mm path/.test(summary), "a SilCam run has a path length and no depth planes");
  assert.equal(await page.evaluate(() => document.getElementById("focpanel").hidden), true, "SilCam images have no focused image");
  // what was run is recorded: PyOPIA's classifier step with this page's classifier, its model's hash, and the file the NetCDF carries it in
  const record = JSON.parse(zip.get("processing.json"));
  assert.equal(record.classifier.sha256, manifest().silcam.model_sha256);
  assert.deepEqual(record.classifier.classes, ["bubble", "copepod", "diatom_chain", "faecal_pellets", "oil", "oily_gas", "other"]);
  assert.equal(record.pyopia_pipeline.steps.load.pipeline_class, "pyopia_web.SilcamLoad");
  assert.equal(record.pyopia_pipeline.general.path_length, 40);
  assert.ok(zip.get("stats-STATS.nc").toString("latin1").includes(manifest().silcam.model_sha256), "the results file records the model's hash");
  assert.equal(JSON.parse(zip.get("settings.json")).instrument.kind, "silcam");
  // a colour montage of the particles
  await page.click("#mont-make");
  await page.waitForFunction(() => !document.getElementById("montimg").hidden && /^Square layout/.test(document.getElementById("montcap").textContent), null, { timeout: 120000 });
  const [d] = await Promise.all([page.waitForEvent("download"), page.click("#mont-save")]);
  const png = fs.readFileSync(await d.path());
  assert.equal(png[25], 2, "the montage is a colour image");
  assertClean(p);
});

test("SilCam images from the zip they come in give the native run's results without a classifier", { timeout: 600000 }, async () => {
  const p = await silcamPage();
  const { page } = p;
  await chooseFiles(page, path.join(silcamDir(), manifest().silcam.zip), images().length);
  assert.equal(await processFiles(page), "");
  const zip = await saveZip(page);
  assertMatchesGolden(zip, "silcam-plain");
  const header = zip.get("particles.csv").toString().split("\n")[0];
  assert.ok(!/probability|predicted/.test(header), "no class columns without a classifier");
  assert.ok(!/Classes/.test(await text(page, "#sumdl")));
  assert.equal(JSON.parse(zip.get("processing.json")).classifier, null);
  assertClean(p);
});

test("files that are not SilCam images are skipped with a reason, and the run carries on", { timeout: 600000 }, async () => {
  const p = await silcamPage();
  const { page } = p;
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "silcam-test-"));        // files are given to the page as paths: a browser test may not pass over 50 MB as buffers
  const header = (shape, descr = "|u1") => {                     // a NumPy file that claims an array of this shape
    const dict = `{'descr': '${descr}', 'fortran_order': False, 'shape': ${shape}, }`;
    const padded = dict + " ".repeat((64 - ((10 + dict.length + 1) % 64)) % 64) + "\n";
    const h = Buffer.alloc(10); h.write("\x93NUMPY", 0, "latin1"); h[6] = 1; h[7] = 0; h.writeUInt16LE(padded.length, 8);
    return Buffer.concat([h, Buffer.from(padded, "latin1")]);
  };
  const first = fs.readFileSync(images()[0]);
  const write = (name, data) => { const f = path.join(folder, name); fs.writeFileSync(f, data); return f; };
  const bad = [
    write("D20220608T184238.100000.silc", Buffer.concat([header("(100000, 100000, 3)"), Buffer.alloc(64)])),
    write("D20220608T184238.200000.silc", Buffer.concat([header("(2056, 2464, 3)", "<f8"), Buffer.alloc(64)])),
    write("D20220608T184238.300000.silc", Buffer.concat([header("(2056, 2464, 3)"), Buffer.alloc(64)])),
    write("D20221301T184238.500000.silc", first),
    write("zzz-no-time.silc", first),
  ];
  const chosen = [...images().slice(0, 4), ...bad];
  await page.setInputFiles("#picker", chosen);
  await page.waitForFunction((n) => new RegExp(`^${n} frames`).test(document.getElementById("localinfo").textContent), chosen.length, { timeout: 120000 });
  await setSettings(page, { "background.window": 2 });
  assert.equal(await processFiles(page), "");
  const zip = await saveZip(page);
  const rows = zip.get("files.csv").toString().trim().split("\n").slice(1).map((l) => l.split(","));
  assert.deepEqual(rows.map((r) => r[2]), ["background", "background", "skipped", "skipped", "skipped", "processed", "processed", "skipped", "skipped"]);
  const reasons = rows.filter((r) => r[2] === "skipped").map((r) => r[3]);
  assert.match(reasons[0], /outside what this page reads|not the length/);
  assert.match(reasons[1], /8-bit/);
  assert.match(reasons[2], /not the length/);
  assert.equal(reasons[3], "no recording time found.");
  assert.equal(reasons[4], "no recording time found.");
  assert.match(await text(page, "#resnote"), /5 files were skipped/);
  fs.rmSync(folder, { recursive: true, force: true });
  assertClean(p);
});

test("a classifier model that cannot be used is refused with a reason, and the run does not use it", { timeout: 300000 }, async () => {
  const p = await silcamPage();
  const { page } = p;
  await page.setInputFiles("#modelfile", { name: "m.keras", mimeType: "application/octet-stream", buffer: Buffer.from("this is not a model file") });
  await page.waitForFunction(() => /cannot be used/.test(document.getElementById("modelinfo").textContent));
  assert.match(await text(page, "#modelinfo"), /m\.keras cannot be used: not a \.keras model file/);
  assert.equal(await page.evaluate(() => document.getElementById("modelclear").hidden), true);
  const damaged = Buffer.from(fs.readFileSync(model()));
  for (let k = 200; k < damaged.length; k += 4099) damaged[k] ^= 0xff;
  await page.setInputFiles("#modelfile", { name: "d.keras", mimeType: "application/octet-stream", buffer: damaged });
  await page.waitForFunction(() => /d\.keras cannot be used/.test(document.getElementById("modelinfo").textContent));
  assertClean(p);
});

test("a SilCam run cut off by a page reload resumes with its classifier to exactly the uninterrupted results", { timeout: 900000 }, async () => {
  const p = await silcamPage();
  const { page } = p;
  await useModel(page, model());
  await chooseFiles(page, images(), images().length);
  await page.click("#process");
  await page.waitForFunction(() => /Autosaved after [6-9]/.test(document.getElementById("autosave").textContent), null, { timeout: 300000 });
  await page.reload();
  await page.waitForFunction(() => !document.getElementById("recovered").hidden, null, { timeout: 30000 });
  assert.match(await text(page, "#recinfo"), /^Interrupted after \d+ of 10 files/);
  await loadEngine(page);
  await chooseFiles(page, images(), images().length);
  await page.click("#recresume");                                          // the model was saved with the run, so it is not chosen again
  const err = await waitForRun(page);
  assert.equal(err, "");
  assert.match(await text(page, "#resnote"), /Resumed after file \d+/);
  const zip = await saveZip(page);
  assertMatchesGolden(zip, "silcam");
  assert.equal(zip.get("particles.csv").toString(), golden("silcam", "particles.csv").toString());
  assert.equal(JSON.parse(zip.get("processing.json")).sessions.length, 2);
  assertClean(p);
});
