// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
import test, { before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  chromium, serve, openPage, closePages, assertClean, loadEngine, setSettings, setRange, chooseFiles, processFiles, saveZip, manifest, variant, text,
} from "./helpers.mjs";

let site, browser;
before(async () => { site = await serve(); browser = await chromium.launch(); });
after(async () => { await browser.close(); site.close(); });
afterEach(closePages);                                    // a finished test frees its pages and their memory

const jsHeapMb = async (p) => {
  const cdp = await p.context.newCDPSession(p.page);
  await cdp.send("Performance.enable");
  const { metrics } = await cdp.send("Performance.getMetrics");
  return metrics.find((m) => m.name === "JSHeapUsedSize").value / 1048576;
};

test("a zip of over 250 MB is read in pieces: the page's memory stays low and a run from it completes", { timeout: 420000 }, async () => {
  const bytes = manifest().big_zip_bytes;
  assert.ok(bytes > 250e6, "the test zip is smaller than 250 MB");
  const p = await openPage(browser, site.url);
  await loadEngine(p.page);
  await chooseFiles(p.page, variant("big.zip"), 140);
  assert.ok((await jsHeapMb(p)) < 150, "the page's JavaScript memory grew with the zip");
  await setSettings(p.page, { "background.mode": "pass", "background.window": 1, "depth.step_z": 10 });
  await setRange(p.page, 1, 3);
  assert.equal(await processFiles(p.page), "");
  assert.match(await text(p.page, "#sumdl"), /Files3 /);
  const wasm = +/WebAssembly memory(\d+) MB/.exec(await text(p.page, "#sumdl"))[1];
  assert.ok(wasm < 1500, `the engine's memory was ${wasm} MB`);
  assert.ok((await jsHeapMb(p)) < 150, "the page's JavaScript memory grew during the run");
  assert.equal((await saveZip(p.page)).get("files.csv").toString().trim().split("\n").length, 4);
  assertClean(p);
});

test("the memory test at 11, 21 and 41 planes fits, and its stack sizes are those of a 1600 x 1200 hologram", { timeout: 600000 }, async () => {
  const p = await openPage(browser, site.url);
  const { page } = p;
  await loadEngine(page);
  await page.evaluate(() => {
    document.getElementById("settings").open = true;                       // the memory test sits inside Settings
    document.getElementById("memtest").open = true;
    for (const i of document.querySelectorAll("#rungs input, #rungs2 input")) i.checked = ["11", "21", "41"].includes(i.value);
  });
  await page.click("#ladder");
  await page.waitForFunction(() => {
    const rows = [...document.querySelectorAll("#ladtab tbody tr")];
    return rows.length === 3 && rows.every((r) => /fits|failed|did not/.test(r.cells[7].textContent));
  }, null, { timeout: 540000 });
  const rows = await page.evaluate(() => [...document.querySelectorAll("#ladtab tbody tr")].map((r) => [...r.cells].map((c) => c.textContent)));
  assert.deepEqual(rows.map((r) => r[0]), ["11", "21", "41"]);
  assert.deepEqual(rows.map((r) => r[1]), ["84 MB", "161 MB", "315 MB"]);        // 1600 x 1200 x 4 bytes (single precision, the default) x planes
  assert.deepEqual(rows.map((r) => r[7]), ["fits", "fits", "fits"]);
  const heap = rows.map((r) => parseInt(r[2], 10));
  assert.ok(heap[0] < heap[1] && heap[1] < heap[2], `the heap did not grow with the planes: ${heap}`);
  assertClean(p);
});
