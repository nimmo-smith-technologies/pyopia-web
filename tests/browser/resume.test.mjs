// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
import test, { before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  chromium, serve, openPage, closePages, assertClean, loadEngine, setSettings, setRange, chooseFiles, saveZip, assertMatchesGolden, assertProcessingRecord, manifest, frames, variant, text,
} from "./helpers.mjs";

let site, browser;
before(async () => { site = await serve(); browser = await chromium.launch(); });
after(async () => { await browser.close(); site.close(); });
afterEach(closePages);                                    // a finished test frees its pages and their memory

// the 12 sample holograms sort first, then six more files, so the range 1 to 12 is a part of what the user chose, as when a whole folder is chosen
const chosen = () => [...frames(), ...manifest().variants.map(variant)];
const settings = () => { const m = manifest(), s = m.scenarios.sample12; return { ...m.overrides, "background.mode": s.mode, "background.window": s.window }; };
const done = (page) => page.waitForFunction(() => /^Done/.test(document.getElementById("procinfo").textContent) || !document.getElementById("procerr").hidden, null, { timeout: 420000 });

test("a run cut off by a page reload resumes from its autosave to exactly the uninterrupted results", { timeout: 600000 }, async () => {
  const p = await openPage(browser, site.url);
  const { page } = p;
  await loadEngine(page);
  await chooseFiles(page, chosen(), 18);
  await setSettings(page, settings());
  await setRange(page, 1, 12);
  await page.click("#process");
  await page.waitForFunction(() => /Autosaved after/.test(document.getElementById("autosave").textContent), null, { timeout: 300000 });
  await page.reload();                                                       // the worker, and the run with it, is gone
  await page.waitForFunction(() => !document.getElementById("recovered").hidden, null, { timeout: 30000 });
  assert.match(await text(page, "#recinfo"), /^Interrupted after \d+ of 12 files, [\d,]+ particles \(saved /);
  await loadEngine(page);
  // the saved results can be shown, and still give a montage and a focused image: the engine takes the saved run up first
  await page.click("#recshow");
  assert.equal(await page.evaluate(() => document.getElementById("mont-make").disabled), false, "a montage can be made from saved results");
  await page.click("#mont-make");
  await page.waitForFunction(() => !document.getElementById("montimg").hidden, null, { timeout: 120000 });
  assert.match(await text(page, "#montcap"), /^Square layout: \d+ of \d+ particles tried/);
  await page.evaluate(() => { document.getElementById("focpanel").open = true; });
  await page.waitForFunction(() => !document.getElementById("focimg").hidden && document.getElementById("focimg").naturalWidth > 0, null, { timeout: 60000 });
  await chooseFiles(page, chosen(), 18);                                    // the browser does not keep chosen files, so they are chosen again
  await page.click("#recresume");
  await done(page);
  assert.equal(await page.evaluate(() => (document.getElementById("procerr").hidden ? "" : document.getElementById("procerr").textContent)), "");
  assert.match(await text(page, "#resnote"), /Resumed after file \d+/);
  const zipR = await saveZip(page);
  assertMatchesGolden(zipR, "sample12");
  assertProcessingRecord(zipR, 2);                                            // the page load that was cut off, and the one that finished
  assertClean(p);
});

test("a run stopped with Stop after this file carries on in place to exactly the uninterrupted results", { timeout: 600000 }, async () => {
  const p = await openPage(browser, site.url);
  const { page } = p;
  await loadEngine(page);
  await chooseFiles(page, frames(), 12);
  await setSettings(page, settings());
  await page.click("#process");
  await page.waitForFunction(() => /File [6-8] of 12/.test(document.getElementById("procinfo").textContent), null, { timeout: 300000 });
  await page.click("#cancel");
  await page.waitForFunction(() => /^Stopped after \d+ of 12 files/.test(document.getElementById("procinfo").textContent), null, { timeout: 120000 });
  assert.match(await text(page, "#resnote"), /Stopped early after \d+ of 12 files/);
  assert.equal(await page.evaluate(() => document.getElementById("resumehere").hidden), false);
  await page.click("#resumehere");
  await done(page);
  assert.equal(await page.evaluate(() => (document.getElementById("procerr").hidden ? "" : document.getElementById("procerr").textContent)), "");
  const zipS = await saveZip(page);
  assertMatchesGolden(zipS, "sample12");
  assertProcessingRecord(zipS, 1);
  assertClean(p);
});
