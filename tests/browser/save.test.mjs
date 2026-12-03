// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
import test, { before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, serve, openPage, closePages, assertClean, loadEngine, setSettings, chooseFiles, processFiles, manifest, frames } from "./helpers.mjs";

let site, browser;
before(async () => { site = await serve(); browser = await chromium.launch(); });
after(async () => { await browser.close(); site.close(); });
afterEach(closePages);                                    // a finished test frees its pages and their memory

const layout = (page, value) => page.evaluate((v) => { const el = document.getElementById("mont-layout"); el.value = v; el.dispatchEvent(new Event("change", { bubbles: true })); }, value);   // the results panel is hidden until a run
const enabled = (page, id) => page.evaluate((i) => !document.getElementById(i).disabled, id);

test("the particles box is for the square montage layout and the relative scale for the circular one", { timeout: 60000 }, async () => {
  const p = await openPage(browser, site.url);
  const { page } = p;
  assert.deepEqual([await enabled(page, "mont-count"), await enabled(page, "mont-relscale")], [true, false]);
  await layout(page, "circular");
  assert.deepEqual([await enabled(page, "mont-count"), await enabled(page, "mont-relscale")], [false, true]);
  assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById("mont-count").closest("label")).opacity), "0.55", "a box that is off looks off");
  await layout(page, "square");
  assert.deepEqual([await enabled(page, "mont-count"), await enabled(page, "mont-relscale")], [true, false]);
  assertClean(p);
});

test("every Save button opens the browser's save dialog with the output name and the file range, where there is one", { timeout: 420000 }, async () => {
  const p = await openPage(browser, site.url);
  const { page } = p;
  await page.addInitScript(() => {                         // a save dialog that answers itself, and keeps what the page asks for and writes
    window.saved = [];
    window.showSaveFilePicker = async (options) => {
      const entry = { name: options.suggestedName, types: options.types, size: 0 };
      window.saved.push(entry);
      return { name: entry.name, createWritable: async () => ({ write: async (blob) => { entry.size = blob.size; }, close: async () => {} }) };
    };
  });
  await page.reload();
  await loadEngine(page);
  await chooseFiles(page, frames().slice(0, 4), 4);
  const m = manifest();
  await setSettings(page, { ...m.overrides, "background.mode": "all", "background.window": 5, "metadata.output_stem": '  My: run/1*?"<>| . ' });
  assert.equal(await processFiles(page), "");
  const names = [];
  for (const id of ["saveall", "savepart", "savesize", "chart-save"]) {
    await page.click("#" + id);
    await page.waitForFunction((n) => window.saved.length === n, names.push(id));
  }
  await page.click("#mont-make");
  await page.waitForFunction(() => !document.getElementById("montimg").hidden, null, { timeout: 120000 });
  await page.click("#mont-save");
  await page.waitForFunction(() => window.saved.length === 5);
  const saved = await page.evaluate(() => window.saved);
  assert.deepEqual(saved.map((s) => s.name), ["My run1-1-4.zip", "My run1-1-4-particles.csv", "My run1-1-4-size-distribution.csv", "My run1-1-4-size-distribution.svg", "My run1-1-4-montage.png"]);
  assert.deepEqual(saved.map((s) => Object.values(s.types[0].accept)[0][0]), [".zip", ".csv", ".csv", ".svg", ".png"]);
  assert.ok(saved.every((s) => s.size > 0), "each file's bytes were written");
  assert.match(await page.evaluate(() => document.getElementById("savemsg").textContent), /^Saved My run1-1-4-size-distribution\.csv\./);
  // the stem is read when saving, so changing it after the run changes the next name; a blank stem gives pyopia-web
  await setSettings(page, { "metadata.output_stem": "" });
  await page.click("#saveall");
  await page.waitForFunction(() => window.saved.length === 6);
  assert.equal((await page.evaluate(() => window.saved))[5].name, "pyopia-web-1-4.zip");
  // closing the dialog saves nothing and says so
  await page.evaluate(() => { window.showSaveFilePicker = async () => { throw new DOMException("closed", "AbortError"); }; });
  await page.click("#saveall");
  await page.waitForFunction(() => /dialog was closed/.test(document.getElementById("savemsg").textContent));
  assertClean(p);
});

test("a folder gives the images directly in it, and says how many in its subfolders were left out", { timeout: 120000 }, async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "folder-test-"));
  const [a, b, c] = frames();
  for (const [name, src] of [["001.pgm", a], ["002.pgm", b], ["003.pgm", c]]) fs.copyFileSync(src, path.join(folder, name));
  fs.writeFileSync(path.join(folder, "notes.txt"), "not an image");
  fs.mkdirSync(path.join(folder, "older"));
  fs.copyFileSync(a, path.join(folder, "older", "001.pgm"));
  fs.copyFileSync(a, path.join(folder, "older", "002.pgm"));
  const p = await openPage(browser, site.url);
  const { page } = p;
  await loadEngine(page);
  await page.setInputFiles("#dirpicker", folder);
  await page.waitForFunction(() => /^3 frames/.test(document.getElementById("localinfo").textContent), null, { timeout: 60000 });
  const info = await page.evaluate(() => document.getElementById("localinfo").textContent);
  assert.match(info, /from 3 files and 0 zips; first 001\.pgm, last 003\.pgm\./);
  assert.match(info, /1 other file was ignored\. 2 files in subfolders were left out\./);
  fs.rmSync(folder, { recursive: true });
  assertClean(p);
});
