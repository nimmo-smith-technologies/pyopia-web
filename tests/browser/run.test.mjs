// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
import test, { before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  chromium, serve, openPage, closePages, assertClean, loadEngine, setSettings, setRange, chooseFiles, processFiles, saveZip, assertMatchesGolden, assertProcessingRecord,
  manifest, frames, variant, goldenCounts, golden, text, FIXTURES,
} from "./helpers.mjs";

let site, withProfile, browser;
before(async () => { site = await serve(); withProfile = await serve(undefined, FIXTURES); browser = await chromium.launch(); });
after(async () => { await browser.close(); site.close(); withProfile.close(); });
afterEach(closePages);                                    // a finished test frees its pages and their memory

const settingsFor = (scenario) => {
  const m = manifest(), s = m.scenarios[scenario];
  return { ...m.overrides, "background.mode": s.mode, "background.window": s.window };
};
async function ready() {
  const p = await openPage(browser, site.url);
  await loadEngine(p.page);
  return p;
}
const counts = async (page) => {
  const summary = await text(page, "#sumdl");
  return { files: +/Files(\d+)/.exec(summary)[1], particles: +/Particles(\d+)/.exec(summary)[1] };
};

test("12 sample holograms give exactly the results of a native run, with a moving-average background", { timeout: 420000 }, async () => {
  const p = await ready();
  await chooseFiles(p.page, frames(), 12);
  await setSettings(p.page, settingsFor("sample12"));
  assert.equal(await processFiles(p.page), "");
  const expected = goldenCounts("sample12");
  assert.deepEqual(await counts(p.page), { files: expected.files, particles: expected.particles });
  const zip12 = await saveZip(p.page);
  assertMatchesGolden(zip12, "sample12");
  const nc12 = zip12.get("stats-STATS.nc").toString("latin1");
  assert.ok(nc12.includes("NOT_SPECIFIED") && !nc12.includes("CC BY-SA"), "with nothing entered, the results file states no licence");
  assertProcessingRecord(zip12, 1);
  // the size distribution can be shown on log-log axes: one point for each size class that has particles
  const dist = golden("sample12", "size_distribution.csv").toString().trim().split("\n").slice(1).map((l) => l.split(","));
  const filled = dist.filter((r) => Number(r[4]) > 0).length;
  const used = dist.map((r, i) => (Number(r[4]) > 0 ? i : -1)).filter((i) => i >= 0);
  const gaps = dist.slice(used[0], used[used.length - 1] + 1).some((r) => Number(r[4]) <= 0);      // empty classes between filled ones are left out
  assert.equal(await p.page.evaluate(() => document.querySelectorAll("#chart rect, #chart-bars").length), 0, "there is no bar chart");
  assert.equal(await p.page.evaluate(() => document.querySelectorAll("#chart circle.pt").length), filled);
  assert.match(await text(p.page, "#chart svg"), /particle size.*per µm per litre/);
  assert.equal(await p.page.evaluate(() => !document.getElementById("chartnote").hidden), gaps, "the note appears when empty classes lie between filled ones");
  assert.equal(await p.page.evaluate(() => document.querySelectorAll("#chart line.edge").length), 0, "no marks at the size class edges");
  const decadeLabels = () => p.page.evaluate(() => [...document.querySelectorAll('#chart text[text-anchor="middle"]:not([transform])')].map((t) => t.textContent));      // the x-axis labels
  assert.ok((await decadeLabels()).includes("100") && !(await decadeLabels()).includes("1000"), "the decade axis around the sample runs from 10 to 100 µm");
  await p.page.selectOption("#chart-axis", "full");
  assert.equal(await p.page.evaluate(() => document.querySelectorAll("#chart circle.pt").length), filled);
  const labels = await decadeLabels();
  for (const decadeLabel of ["10", "100", "1000", "10000"]) assert.ok(labels.includes(decadeLabel), `the full axis is labelled ${decadeLabel}`);
  // the plot is saved as a stand-alone SVG on a white page, without the page's theme variables
  const [download] = await Promise.all([p.page.waitForEvent("download"), p.page.click("#chart-save")]);
  assert.match(download.suggestedFilename(), /-size-distribution\.svg$/);
  const svg = fs.readFileSync(await download.path(), "utf8");
  assert.match(svg, /^<\?xml[^>]*\?>\s*<svg [^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.equal((svg.match(/<circle /g) || []).length, filled);
  assert.ok(svg.includes('fill="#ffffff"') && !svg.includes("var("), "a white background and plain colours");
  assert.match(await text(p.page, "#chartmsg"), /Downloaded .*\.svg/);
  // a montage of the particles, made from the run this page holds: the same results give the same picture, and it can be saved
  const makeMontage = async (caption) => {
    await p.page.click("#mont-make");
    await p.page.waitForFunction((c) => !document.getElementById("montimg").hidden && c.test(document.getElementById("montcap").textContent), /^(Square|Circular) layout/, { timeout: 120000 });
    const [d] = await Promise.all([p.page.waitForEvent("download"), p.page.click("#mont-save")]);
    assert.match(caption, /.*/);
    return { name: d.suggestedFilename(), png: fs.readFileSync(await d.path()) };
  };
  const m1 = await makeMontage("square");
  assert.match(m1.name, /-montage\.png$/);
  assert.equal(m1.png.subarray(1, 4).toString(), "PNG");
  assert.deepEqual([m1.png.readUInt32BE(16), m1.png.readUInt32BE(20)], [1024, 1024]);
  assert.match(await text(p.page, "#montcap"), /^Square layout: \d+ of \d+ particles tried/);
  assert.ok((await makeMontage("square again")).png.equals(m1.png), "the same results give the same montage");
  // a square montage has a number of particles; a circular one tries every particle and has a relative scale instead
  const off = (id) => p.page.evaluate((i) => document.getElementById(i).disabled, id);
  assert.deepEqual([await off("mont-count"), await off("mont-relscale")], [false, true]);
  await p.page.selectOption("#mont-layout", "circular");
  assert.deepEqual([await off("mont-count"), await off("mont-relscale")], [true, false]);
  await p.page.selectOption("#mont-size", "512");
  const m2 = await makeMontage("circular");
  assert.deepEqual([m2.png.readUInt32BE(16), m2.png.readUInt32BE(20)], [512, 512]);
  assert.match(await text(p.page, "#montcap"), /^Circular layout, largest first: all (\d+) particles tried at relative scale 1,/);
  await p.page.fill("#mont-relscale", "0.5");
  const m3 = await makeMontage("circular, half scale");
  assert.match(await text(p.page, "#montcap"), /at relative scale 0\.5,/);
  assert.ok(!m3.png.equals(m2.png), "a smaller relative scale gives a different montage");
  await p.page.fill("#mont-relscale", "2");
  await p.page.click("#mont-make");
  assert.match(await text(p.page, "#montcap"), /Relative scale must be a number from 0\.05 to 1/);
  // the focused image is in a panel that starts closed; enhancing the contrast changes the picture
  assert.equal(await p.page.evaluate(() => document.getElementById("focpanel").open), false, "the focused image panel starts closed");
  await p.page.evaluate(() => { document.getElementById("focpanel").open = true; });
  await p.page.waitForFunction(() => !document.getElementById("focimg").hidden && document.getElementById("focimg").naturalWidth > 0);
  const focMean = () => p.page.evaluate(() => {          // the mean brightness of the picture on show (the page's security policy does not allow fetching a blob)
    const i = document.getElementById("focimg"), c = document.createElement("canvas");
    c.width = i.naturalWidth; c.height = i.naturalHeight;
    const g = c.getContext("2d"); g.drawImage(i, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let t = 0; for (let k = 0; k < d.length; k += 4) t += d[k];
    return t / (d.length / 4);
  });
  const plain = await focMean();
  const before = await p.page.evaluate(() => document.getElementById("focimg").src);
  await p.page.check("#foc-enhance");
  await p.page.waitForFunction((b) => document.getElementById("focimg").src !== b && document.getElementById("focimg").complete, before);
  assert.ok(Math.abs((await focMean()) - plain) > 0.01, "enhancing the contrast changes the focused image");
  assertClean(p);
});

test("a background made from all the files gives the native run's results and counts", { timeout: 300000 }, async () => {
  const p = await ready();
  await chooseFiles(p.page, frames().slice(0, 4), 4);
  await setSettings(p.page, settingsFor("all4"));
  assert.equal(await processFiles(p.page), "");
  const expected = goldenCounts("all4");
  assert.equal(expected.used_for_background, 0);
  assert.match(await text(p.page, "#sumdl"), new RegExp(`Files${expected.files} \\(0 built the background, ${expected.processed} analysed\\)`));
  assert.equal((await counts(p.page)).particles, expected.particles);
  assertMatchesGolden(await saveZip(p.page), "all4");
  assertClean(p);
});

test("PGM, TIFF and PNG files named by time give the native run's results", { timeout: 300000 }, async () => {
  const p = await ready();
  const names = manifest().variants;
  await chooseFiles(p.page, names.map(variant), names.length);
  await p.page.evaluate(() => { document.getElementById("settings").open = true; });
  await setSettings(p.page, { ...settingsFor("variants"), "metadata.title": "Browser test", "metadata.license": "CC BY 4.0" });
  assert.equal(await processFiles(p.page), "");
  const zipV = await saveZip(p.page);
  assertMatchesGolden(zipV, "variants");
  const nc = zipV.get("stats-STATS.nc").toString("latin1");          // the attributes are stored as plain text in the file
  assert.ok(nc.includes("Browser test") && nc.includes("CC BY 4.0"), "the results file carries the title and licence that were set");
  assert.ok(!nc.includes("CC BY-SA"), "PyOPIA's default licence is not written");
  assertClean(p);
});

test("a zip with junk entries, a folder and reversed order gives the same results as the files themselves", { timeout: 300000 }, async () => {
  const p = await ready();
  await chooseFiles(p.page, variant("junk-reversed.zip"), manifest().variants.length);
  await setSettings(p.page, settingsFor("variants"));
  assert.equal(await processFiles(p.page), "");
  assertMatchesGolden(await saveZip(p.page), "variants");
  assertClean(p);
});

test("a file with no recording time in the middle of the list is skipped, and the run carries on", { timeout: 300000 }, async () => {
  const p = await ready();
  const [first, , third] = frames();
  const file = (name, from) => ({ name, mimeType: "application/octet-stream", buffer: fs.readFileSync(from) });      // Playwright cannot mix paths and buffers
  await p.page.setInputFiles("#picker", [file("001-2043.pgm", first), file("001-2050.pgm", variant("plain-7.pgm")), file("001-2055.pgm", third)]);
  await p.page.waitForFunction(() => /^3 frames/.test(document.getElementById("localinfo").textContent));
  await setSettings(p.page, { "background.mode": "pass", "background.window": 1, "depth.step_z": 10 });
  await setRange(p.page, 1, 3);
  assert.equal(await processFiles(p.page), "");
  assert.match(await text(p.page, "#sumdl"), /Files3 \(1 built the background, 1 analysed, 1 skipped\)/);
  assert.match(await text(p.page, "#resnote"), /1 file was skipped.*001-2050\.pgm/);
  const rows = await p.page.evaluate(() => [...document.getElementById("filetab").tBodies[0].rows].map((r) => r.textContent.replace(/\s+/g, " ")));
  assert.match(rows[1], /001-2050.*skipped: no recording time found\./);
  const files = (await saveZip(p.page)).get("files.csv").toString().trim().split("\n").map((l) => l.split(","));
  assert.deepEqual(files.map((r) => r.slice(1, 4)), [["file", "status", "reason"], ["001-2043.pgm", "background", ""], ["001-2050.pgm", "skipped", "no recording time found."], ["001-2055.pgm", "processed", ""]]);
  assertClean(p);
});

test("an instrument profile sets the settings and finds the recording time in the file names", { timeout: 300000 }, async () => {
  const p = await openPage(browser, withProfile.url + "?profile=profiles/test-instrument.json");
  const { page } = p;
  await loadEngine(page);
  const files = frames().slice(0, 6).map((from, i) => ({ name: `frame_20260105T12000${i}_250ms.pgm`, mimeType: "application/octet-stream", buffer: fs.readFileSync(from) }));
  await page.setInputFiles("#picker", files);
  await page.waitForFunction(() => /^6 frames/.test(document.getElementById("localinfo").textContent));
  await page.evaluate(() => { document.getElementById("settings").open = true; });      // the profile buttons are in Settings
  await page.click("#profilebtns button:has-text('Test instrument')");           // the profile's settings are applied, and the depth step with them
  assert.equal(await page.evaluate(() => document.getElementById("set-depth-step_z").value), "10");
  assert.match(await text(page, "#presetnote"), /used by the browser tests/);
  await setSettings(page, { "background.mode": "pass", "background.window": 1 });
  assert.equal(await processFiles(page), "");
  const zip = await saveZip(page);
  // the same images as the variants run, so the same particles; only the file names and the times (from the profile's pattern) differ
  const rows = (csv) => csv.toString().trim().split("\n").map((l) => l.split(","));
  const got = rows(zip.get("particles.csv")), want = rows(golden("variants", "particles.csv"));
  assert.deepEqual(got.slice(1).map((r) => r.slice(2)), want.slice(1).map((r) => r.slice(2)).filter((_, i) => got[i + 1]), "the particles differ from the native run");
  assert.deepEqual([...new Set(got.slice(1).map((r) => r[0]))].sort(), files.slice(1).map((f) => f.name));
  for (const r of got.slice(1)) assert.match(r[1], new RegExp(`^2026-01-05 12:00:0${/T12000(\d)_/.exec(r[0])[1]}\\.25`));      // the time is the profile pattern's, not the embedded one
  const settings = JSON.parse(zip.get("settings.json"));
  assert.deepEqual(settings.profile, { id: "test-instrument", modified: false });
  assert.equal(settings.depth.step_z, 10);
  assertClean(p);
});
