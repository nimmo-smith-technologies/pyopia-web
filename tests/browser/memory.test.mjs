// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
import test, { before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, openPage, closePages, assertClean, loadEngine, setSettings, text } from "./helpers.mjs";

let site, browser;
before(async () => { site = await serve(); browser = await chromium.launch(); });
after(async () => { await browser.close(); site.close(); });
afterEach(closePages);                                    // a finished test frees its pages and their memory

const KEY = "pyopia-web.memory";
const warns = (page) => page.evaluate(() => document.getElementById("derived").classList.contains("warn"));
const remembered = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);

test("with no history the default does not warn, and a 0.25 mm step is warned about", { timeout: 60000 }, async () => {
  const p = await openPage(browser, site.url);
  assert.match(await text(p.page, "#derived"), /^11 depth planes, about 533 MB of memory for 1600 x 1200 images\.$/);
  assert.equal(await warns(p.page), false);
  await setSettings(p.page, { "depth.step_z": 0.25 });
  assert.match(await text(p.page, "#derived"), /^201 depth planes, about 2,029 MB of memory for 1600 x 1200 images\. That may not fit in this browser/);
  assert.equal(await warns(p.page), true);
  assertClean(p);
});

test("a remembered failure sets the limit, and a remembered success lifts the first guess", { timeout: 60000 }, async () => {
  const p = await openPage(browser, site.url);
  const { page } = p;
  await page.evaluate((k) => localStorage.setItem(k, JSON.stringify({ ok: 971, fail: 1530 })), KEY);
  await page.reload();
  assert.match(await text(page, "#devmem"), /^Remembered for this browser: completed with about 971 MB, ran out at about 1530 MB\./);
  await setSettings(page, { "depth.step_z": 0.5 });                                 // 101 planes, about 1,242 MB: below the failure
  assert.equal(await warns(page), false);
  await setSettings(page, { "depth.step_z": 0.3 });                                 // 168 planes, about 1,769 MB: above it
  assert.match(await text(page, "#derived"), /ran out of memory at about 1530 MB, so this will probably not fit/);
  assert.equal(await warns(page), true);
  await page.evaluate((k) => localStorage.setItem(k, JSON.stringify({ ok: 2000 })), KEY);
  await page.reload();
  await setSettings(page, { "depth.step_z": 0.3 });                                 // about 1,769 MB, within what this browser has managed
  assert.equal(await warns(page), false);
  assertClean(p);
});

test("a restart during the memory test is remembered as a failure, and Clear results forgets it", { timeout: 300000 }, async () => {
  const p = await openPage(browser, site.url);
  const { page } = p;
  await page.evaluate(() => sessionStorage.setItem("pyopia-web.running", JSON.stringify({ planes: 21, t: Date.now() })));
  await page.reload();                                                                  // as if the page had restarted part-way through 21 planes
  assert.match(await text(page, "#notice"), /restarted while reconstructing 21 planes/);
  assert.equal((await remembered(page)).fail, 535);                                      // the stack estimate for 21 planes of 1600 x 1200 in single precision
  assert.match(await text(page, "#devmem"), /ran out at about 535 MB/);
  await loadEngine(page);                                                               // Clear results, like the rest of Settings, works once the engine is loaded
  await page.evaluate(() => { document.getElementById("settings").open = true; document.getElementById("memtest").open = true; });
  await page.click("#clearres");
  assert.equal(await remembered(page), null);
  assert.equal(await page.evaluate(() => document.getElementById("devmem").hidden), true);
  assertClean(p);
});

test("a completed memory test is remembered for the next visit", { timeout: 300000 }, async () => {
  const p = await openPage(browser, site.url);
  const { page } = p;
  await loadEngine(page);
  await page.evaluate(() => {
    document.getElementById("settings").open = true;
    document.getElementById("memtest").open = true;
    for (const i of document.querySelectorAll("#rungs input, #rungs2 input")) i.checked = i.value === "11";
  });
  await page.click("#ladder");
  await page.waitForFunction(() => { const c = document.querySelector("#ladtab tbody tr:last-child td:last-child"); return c && /fits|failed|did not/.test(c.textContent); }, null, { timeout: 200000 });
  const { ok, fail } = await remembered(page);
  assert.ok(ok >= 300 && ok <= 900, `the remembered memory was ${ok} MB`);
  assert.equal(fail, undefined);
  await page.reload();
  assert.match(await text(page, "#devmem"), new RegExp(`completed with about ${ok} MB`));
  assert.match(await page.inputValue("#summary"), new RegExp(`Remembered for this browser: completed with about ${ok} MB`));      // so a copied summary carries it
  assertClean(p);
});
