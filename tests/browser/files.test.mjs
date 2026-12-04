// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
import test, { before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, serve, openPage, closePages, assertClean, loadEngine, setSettings, chooseFiles, waitForRun, frames, text } from "./helpers.mjs";

let site, browser;
before(async () => { site = await serve(); browser = await chromium.launch(); });
after(async () => { await browser.close(); site.close(); });
afterEach(closePages);

// a SilCam image (a NumPy array of 8-bit colour) of a given size, with a few dark discs, written to a file
function silcamFile(dir, name, size) {
  const header = `{'descr': '|u1', 'fortran_order': False, 'shape': (${size}, ${size}, 3), }`;
  let pad = 64 - ((10 + header.length + 1) % 64);
  const text = header + " ".repeat(pad % 64) + "\n";
  const head = Buffer.alloc(10 + text.length);
  head.write("\x93NUMPY", 0, "latin1");
  head[6] = 1; head[7] = 0; head.writeUInt16LE(text.length, 8); head.write(text, 10, "latin1");
  const body = Buffer.alloc(size * size * 3, 220);
  for (let y = 40; y < 52; y++) for (let x = 40; x < 52; x++) body.fill(60, (y * size + x) * 3, (y * size + x) * 3 + 3);
  const file = path.join(dir, name);
  fs.writeFileSync(file, Buffer.concat([head, body]));
  return file;
}

test("the cards are in the order example data (in the header), engine, files, memory test, settings, process; the instrument is chosen in Files, and the memory test shows one kind", { timeout: 60000 }, async () => {
  const p = await openPage(browser, site.url);
  const { page } = p;
  const order = await page.evaluate(() => ["exampledata", "engine", "filescard", "memtest", "settings"].map((id) => document.getElementById(id)).concat(document.getElementById("process").closest("section"))
    .map((e, i, all) => (i ? !!(all[i - 1].compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING) : true)));
  assert.deepEqual(order, [true, true, true, true, true, true]);
  await page.waitForFunction(() => !document.getElementById("useexample").disabled);
  assert.equal(await text(page, "#useexample"), "Use example settings");
  assert.equal(await page.evaluate(() => document.querySelector("#filescard legend").firstChild.textContent), "Instrument", "the kind of images is chosen with the files");
  assert.equal(await page.evaluate(() => document.querySelector("#fields legend").firstChild.textContent), "Optics");
  assert.match(await text(page, "#exampledata"), /Holograms[\s\S]*SilCam images/);
  const shown = () => page.evaluate(() => [!document.getElementById("memholo").hidden, !document.getElementById("memsil").hidden]);
  assert.deepEqual(await shown(), [true, false]);
  await setSettings(page, { "instrument.kind": "silcam" });
  assert.deepEqual(await shown(), [false, true]);
  await setSettings(page, { "instrument.kind": "holo" });
  assert.equal(await page.evaluate(() => document.querySelectorAll("a.doclink").length), 8, "one docs link per section, and none for the outputs");
  assert.equal(await page.evaluate(() => document.querySelectorAll("#fields label a").length), 0, "none on single settings");
  assertClean(p);
});

test("the background can be none, which turns off the number of files and the division", { timeout: 60000 }, async () => {
  const p = await openPage(browser, site.url);
  const { page } = p;
  assert.ok(await page.evaluate(() => [...document.getElementById("set-background-mode").options].some((o) => o.value === "none")));
  await setSettings(page, { "background.mode": "none" });
  assert.deepEqual(await page.evaluate(() => ["set-background-window", "set-background-divide"].map((id) => document.getElementById(id).disabled)), [true, true]);
  await setSettings(page, { "background.mode": "accurate" });
  assert.deepEqual(await page.evaluate(() => ["set-background-window", "set-background-divide"].map((id) => document.getElementById(id).disabled)), [false, false]);
  assertClean(p);
});

test("choosing files sets the kind of images and their size, and the SilCam memory test flags the Settings", { timeout: 600000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pyopia-web-silc-"));
  const p = await openPage(browser, site.url);
  const { page } = p;
  await loadEngine(page);
  assert.equal(await page.evaluate(() => document.getElementById("set-instrument-kind").value), "holo");
  assert.match(await text(page, "#testsize"), /1600 × 1200 pixels, assumed/);
  // SilCam images while the page is set to holograms: it switches, and takes the size from the images
  await page.setInputFiles("#picker", [silcamFile(dir, "D20220608T184230.000000.silc", 96), silcamFile(dir, "D20220608T184231.000000.silc", 96)]);
  await page.waitForFunction(() => /Images are 96 × 96 pixels/.test(document.getElementById("localinfo").textContent), null, { timeout: 120000 });
  assert.equal(await page.evaluate(() => document.getElementById("set-instrument-kind").value), "silcam");
  assert.match(await text(page, "#testsize"), /96 × 96 pixels, from your files/);
  assert.match(await text(page, "#derived"), /for 96 x 96 images/);
  // the SilCam test, with a background of one file
  await page.evaluate(() => { document.getElementById("memtest").open = true; for (const i of document.querySelectorAll("#silrungs input")) i.checked = i.value === "1"; });
  await page.click("#silladder");
  await page.waitForFunction(() => /fits/.test(document.querySelector("#siltab tbody").textContent), null, { timeout: 300000 });
  assert.match(await text(page, "#siltab tbody tr"), /^1\d+ MB[\d.]+ s\d+fits$/);
  assert.ok(await page.evaluate(() => JSON.parse(localStorage.getItem("pyopia-web.memory")).ok > 0), "the test's memory is remembered");
  // what the browser has managed flags the Settings: more than a test completed with is unflagged or tight, less is fits, at or above a failure is over
  const flag = async (memory) => {
    await page.evaluate((m) => { localStorage.setItem("pyopia-web.memory", JSON.stringify(m)); }, memory);
    await setSettings(page, { "background.window": 3 });
    return page.evaluate(() => [document.getElementById("settings").dataset.memory, document.getElementById("setsummary").textContent]);
  };
  const fits = await flag({ ok: 99999 });
  assert.equal(fits[0], "fits");
  assert.match(fits[1], /fits in this browser/);
  const over = await flag({ fail: 1 });
  assert.equal(over[0], "over");
  assert.match(over[1], /may not fit in this browser/);
  // holograms switch it back, with their own size
  await page.setInputFiles("#picker", frames().slice(0, 2));
  await page.waitForFunction(() => /Images are \d+ × \d+ pixels/.test(document.getElementById("localinfo").textContent) && /frames/.test(document.getElementById("localinfo").textContent), null, { timeout: 120000 });
  assert.equal(await page.evaluate(() => document.getElementById("set-instrument-kind").value), "holo");
  assert.match(await text(page, "#testsize"), /pixels, from your files/);
  assert.doesNotMatch(await text(page, "#testsize"), /96 × 96/);
  assertClean(p);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("a second memory test starts from a fresh engine, so its heap reading falls back, and the chosen files are kept", { timeout: 600000 }, async () => {
  const p = await openPage(browser, site.url);
  const { page } = p;
  await loadEngine(page);
  await page.setInputFiles("#picker", frames().slice(0, 3));
  await page.waitForFunction(() => /Images are \d+ × \d+ pixels/.test(document.getElementById("localinfo").textContent), null, { timeout: 120000 });
  await page.evaluate(() => { document.getElementById("memtest").open = true; });
  const run = async (planes) => {
    await page.evaluate((n) => { for (const i of document.querySelectorAll("#rungs input, #rungs2 input")) i.checked = i.value === String(n); document.getElementById("ladtab").tBodies[0].replaceChildren(); }, planes);
    await page.click("#ladder");
    await page.waitForFunction(() => /fits/.test(document.querySelector("#ladtab tbody").textContent), null, { timeout: 400000 });
    await page.waitForFunction(() => !document.getElementById("ladder").disabled);
    return page.evaluate(() => Number(document.querySelector("#ladtab tbody tr").cells[2].textContent.replace(/\D/g, "")));
  };
  const big = await run(41);
  const small = await run(11);
  assert.ok(small < big, `the second, smaller test read ${small} MB after a first of ${big} MB`);
  assert.match(await text(page, "#localinfo"), /^3 frames/, "the files were read again");
  assertClean(p);
});

test("choosing other files takes the old results off the page, so they are not shown beside the new input", { timeout: 300000 }, async () => {
  const p = await openPage(browser, site.url);
  const { page } = p;
  await loadEngine(page);
  await page.setInputFiles("#picker", frames().slice(0, 2));
  await page.waitForFunction(() => /frames/.test(document.getElementById("localinfo").textContent), null, { timeout: 120000 });
  await page.evaluate(() => { document.getElementById("results").hidden = false; });
  await page.setInputFiles("#picker", frames().slice(1, 3));
  await page.waitForFunction(() => /frames/.test(document.getElementById("localinfo").textContent) && document.getElementById("results").hidden, null, { timeout: 120000 });
  // files that are none of the supported kinds change nothing, so results stay
  await page.evaluate(() => { document.getElementById("results").hidden = false; });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pyopia-web-none-"));
  fs.writeFileSync(path.join(dir, "notes.txt"), "x");
  await page.setInputFiles("#picker", [path.join(dir, "notes.txt")]);
  await page.waitForFunction(() => /None of those/.test(document.getElementById("localinfo").textContent));
  assert.equal(await page.evaluate(() => document.getElementById("results").hidden), false);
  assertClean(p);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("a centred background analyses every file, each with a background from its neighbours on both sides", { timeout: 600000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pyopia-web-centred-"));
  const p = await openPage(browser, site.url);
  const { page } = p;
  await loadEngine(page);
  assert.ok(await page.evaluate(() => [...document.getElementById("set-background-mode").options].some((o) => o.value === "centred")));
  const files = [0, 1, 2, 3].map((i) => silcamFile(dir, `D20220608T18423${i}.000000.silc`, 96));
  await page.setInputFiles("#picker", files);
  await page.waitForFunction(() => /Images are 96 × 96 pixels/.test(document.getElementById("localinfo").textContent), null, { timeout: 120000 });
  await setSettings(page, { "background.mode": "centred", "background.window": 2 });
  assert.match(await text(page, "#filesinfo"), /nearest files, before and after it, and every file is analysed/);
  await page.click("#process");
  await page.waitForFunction(() => !document.getElementById("results").hidden || !document.getElementById("procerr").hidden, null, { timeout: 300000 });
  assert.equal(await page.evaluate(() => document.getElementById("procerr").hidden), true, await page.evaluate(() => document.getElementById("procerr").textContent));
  assert.match(await text(page, "#sumdl"), /4 \(0 built the background, 4 analysed\)/);
  assert.equal(await page.evaluate(() => document.querySelectorAll("#filetab tbody tr").length), 4);
  assertClean(p);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("files chosen or dropped while a run is going are refused, and the run finishes with its own files", { timeout: 600000 }, async () => {
  const p = await openPage(browser, site.url);
  const { page } = p;
  await loadEngine(page);
  const all = frames();
  await chooseFiles(page, all.slice(0, 3), 3);
  await setSettings(page, { "background.window": 1 });
  await page.click("#process");
  await page.waitForFunction(() => !document.getElementById("cancel").hidden);          // the run is going
  await page.setInputFiles("#picker", all.slice(5, 7));
  await page.waitForFunction(() => /Wait for the run or test to finish/.test(document.getElementById("localinfo").textContent));
  assert.match(await text(page, "#localinfo"), /3 frames/, "the files in use are still described");
  assert.equal(await page.evaluate(() => document.getElementById("results").hidden), true, "the results of the run in progress are not touched");
  assert.equal(await waitForRun(page), "");
  assert.match(await text(page, "#sumdl"), /3 \(1 built the background, 2 analysed\)/);
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll("#filetab tbody tr td.name")].map((e) => e.textContent)), all.slice(0, 3).map((f) => path.basename(f).replace(/\.[^.]+$/, "")));
  // when the run is over, other files can be chosen again
  await chooseFiles(page, all.slice(7, 9), 2);
  assertClean(p);
});
