// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
import test, { before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium, serve, openPage, closePages, assertClean, frames, FIXTURES } from "./helpers.mjs";

// Embedded use (site/embed.js): a page at the same address holds this one in a frame and adds ?embed=1.
// The host page is tests/browser/fixtures/embed-host/host.html; it keeps what the frame sends in window.got.
let browser, site;
before(async () => { browser = await chromium.launch(); site = await serve(undefined, path.join(FIXTURES, "embed-host")); });
after(async () => { await browser.close(); site.close(); });
afterEach(closePages);

async function host(query) {
  const p = await openPage(browser, site.url + "host.html", { width: 1000 });
  await p.page.evaluate((q) => window.open_("index.html" + q), query);
  const frame = p.page.frames().find((f) => f.url().includes("index.html"));
  await frame.waitForFunction(() => document.getElementById("useexample") !== null && window.pyopiaSchema);
  return { ...p, frame };
}
const given = (p) => p.page.evaluate(() => window.got.map((m) => m.type));
const send = (p, message) => p.page.evaluate((m) => window.send(m), message);
const settle = (p) => p.page.waitForTimeout(400);

test("with ?embed=1 in a frame the page hides its title bar, says it is ready and reports its height", { timeout: 60000 }, async () => {
  const p = await host("?embed=1");
  await p.page.waitForFunction(() => window.got.some((m) => m.type === "pyopia-web:height"));
  assert.ok((await given(p)).includes("pyopia-web:ready"));
  const height = await p.page.evaluate(() => window.got.find((m) => m.type === "pyopia-web:height").height);
  assert.ok(Number.isInteger(height) && height > 200, "the height is a whole number of pixels");
  assert.equal(await p.frame.evaluate(() => document.documentElement.classList.contains("embedded")), true);
  assert.equal(await p.frame.evaluate(() => getComputedStyle(document.querySelector("header.top")).display), "none");
  assert.equal(await p.frame.evaluate(() => getComputedStyle(document.querySelector("footer")).display === "none"), false, "the licence notices stay");
  assertClean(p);
});

test("without ?embed=1 the page is as usual, in a frame or not, and does not answer the host", { timeout: 60000 }, async () => {
  const p = await host("");
  await send(p, { type: "pyopia-web:theme", scheme: "dark", colors: { bg: "#112233" } });
  await send(p, { type: "pyopia-web:settings", settings: { "optics.pixel_um": 3 } });
  await settle(p);
  assert.deepEqual(await given(p), []);
  assert.equal(await p.frame.evaluate(() => document.documentElement.classList.contains("embedded")), false);
  assert.equal(await p.frame.evaluate(() => document.documentElement.style.getPropertyValue("--bg")), "");
  assert.notEqual(await p.frame.evaluate(() => document.getElementById("set-optics-pixel_um").value), "3");
  assert.notEqual(await p.frame.evaluate(() => getComputedStyle(document.querySelector("header.top")).display), "none");
  // the same page opened on its own, with ?embed=1: no frame, so nothing changes
  const alone = await openPage(browser, site.url + "index.html?embed=1");
  assert.equal(await alone.page.evaluate(() => document.documentElement.classList.contains("embedded")), false);
  assertClean(p);
  assertClean(alone);
});

test("the host sets colours and settings, and only what the page offers is taken", { timeout: 60000 }, async () => {
  const p = await host("?embed=1");
  await send(p, { type: "pyopia-web:theme", scheme: "dark", colors: { bg: "#112233", accent: "red", text: "#abc", "evil": "#000000", "bad": "#AA0000" } });
  await send(p, { type: "pyopia-web:settings", settings: {
    "optics.pixel_um": 3, "optics.wavelength_nm": 660, "depth.step_z": 0.5, "optics.n": "water",
    "no.such.key": 1, "optics.offset_mm": Infinity } });
  await settle(p);
  const seen = await p.frame.evaluate(() => {
    const css = (k) => document.documentElement.style.getPropertyValue("--" + k);
    const val = (k) => document.getElementById("set-" + k.replace(".", "-")).value;
    return {
      scheme: document.documentElement.getAttribute("data-theme"), bg: css("bg"), accent: css("accent"), text: css("text"), evil: css("evil"), bad: css("bad"),
      pixel: val("optics.pixel_um"), wavelength: val("optics.wavelength_nm"), step: val("depth.step_z"), n: val("optics.n"), offset: val("optics.offset_mm"),
    };
  });
  assert.equal(seen.scheme, "dark");
  assert.equal(seen.bg, "#112233");
  assert.equal(seen.bad, "#AA0000");
  assert.deepEqual([seen.accent, seen.text, seen.evil], ["", "", ""], "only six-digit hex colours with the page's own names are taken");
  assert.deepEqual([seen.pixel, seen.wavelength, seen.step], ["3", "660", "0.5"]);
  assert.notEqual(seen.n, "water", "a number setting does not take text");
  assert.notEqual(seen.offset, "Infinity");
  assertClean(p);
});

test("messages from any window but the one that holds the frame are ignored", { timeout: 60000 }, async () => {
  const p = await host("?embed=1");
  const bg = () => p.frame.evaluate(() => document.documentElement.style.getPropertyValue("--bg"));
  // a second frame of the host (same address, so only the sender tells it apart), and the page itself, both post a colour to the page
  await p.page.evaluate(() => document.getElementById("other").contentWindow.eval(
    'window.parent.frames[0].postMessage({ type: "pyopia-web:theme", colors: { bg: "#445566" } }, "*")'));
  await p.frame.evaluate(() => window.postMessage({ type: "pyopia-web:theme", colors: { bg: "#778899" } }, location.origin));
  await settle(p);
  assert.equal(await bg(), "");
  await send(p, { type: "pyopia-web:theme", colors: { bg: "#112233" } });
  await settle(p);
  assert.equal(await bg(), "#112233", "the holder's own message is taken");
  assertClean(p);
});

const handOver = (p, paths) => p.page.evaluate(([names, byteLists]) => {
  window.send({ type: "pyopia-web:files", files: names.map((n, i) => new File([new Uint8Array(byteLists[i])], n)) });
}, [paths.map((f) => path.basename(f)), paths.map((f) => [...fs.readFileSync(f)])]);

test("the host hands over files: the engine loads, the files are read, and the settings given are applied again, also for the same files again", { timeout: 400000 }, async () => {
  const p = await host("?embed=1");
  const chosen = frames().slice(0, 3);
  await send(p, { type: "pyopia-web:settings", settings: { "optics.pixel_um": 3 } });
  await handOver(p, chosen);
  await p.frame.waitForFunction(() => /^3 frames/.test(document.getElementById("localinfo").textContent), null, { timeout: 300000 });
  await p.frame.waitForFunction(() => document.getElementById("set-optics-pixel_um").value === "3", null, { timeout: 30000 });
  // the same files again, the page words them just as before: the settings still come back at once, not after the longest wait (two minutes)
  await p.frame.evaluate(() => { const el = document.getElementById("set-optics-pixel_um"); el.value = "9"; el.dispatchEvent(new Event("change", { bubbles: true })); });
  await handOver(p, chosen);
  await p.frame.waitForFunction(() => document.getElementById("set-optics-pixel_um").value === "3", null, { timeout: 20000 });
  assertClean(p);
});
