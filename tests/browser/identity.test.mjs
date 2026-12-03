// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
import test, { before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, openPage, closePages, assertClean } from "./helpers.mjs";

let site, browser;
before(async () => { site = await serve(); browser = await chromium.launch(); });
after(async () => { await browser.close(); site.close(); });
afterEach(closePages);                                    // a finished test frees its pages and their memory

const box = (page, selector) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }, selector);

test("the logo is at the left with the title and subtitle beside it, and the source link is at the right", { timeout: 60000 }, async () => {
  const p = await openPage(browser, site.url, { width: 1000 });
  const { page } = p;
  await page.waitForFunction(() => document.getElementById("brandlogo").complete);
  const [logo, title, sub, repo] = [await box(page, "#brandlogo"), await box(page, "#brandtitle"), await box(page, "header.top .muted"), await box(page, "header.top .repo")];
  assert.ok(logo.w > 0 && logo.h > 0, "the logo is drawn");
  assert.ok(logo.x < title.x && title.x - (logo.x + logo.w) < 30, "the title is just right of the logo");
  assert.ok(Math.abs(sub.x - title.x) < 1 && sub.y > title.y, "the subtitle is under the title");
  assert.ok(repo.x > title.x + title.w, "the source link is right of the title");
  const header = await box(page, "header.top");
  assert.ok(Math.abs(repo.x + repo.w - (header.x + header.w - 16)) < 2, "and at the right edge of the header's column");
  assertClean(p);
});

test("at phone width the header fits without scrolling sideways", { timeout: 60000 }, async () => {
  const p = await openPage(browser, site.url, { width: 360 });
  assert.equal(await p.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  assertClean(p);
});

test("the icons for the tab, the bookmark and the home screen exist, and the manifest names them", { timeout: 60000 }, async () => {
  const p = await openPage(browser, site.url);
  const { page } = p;
  const links = await page.evaluate(() => [...document.querySelectorAll("link[rel~=icon], link[rel=apple-touch-icon], link[rel=manifest]")].map((l) => [l.rel, l.getAttribute("href")]));
  assert.deepEqual(links.map((l) => l[0]), ["icon", "icon", "apple-touch-icon", "manifest"]);
  const size = (href) => page.evaluate(async (u) => { const r = await fetch(u); const b = new Uint8Array(await r.arrayBuffer()); return { ok: r.ok, type: r.headers.get("content-type"), w: b.length > 24 ? new DataView(b.buffer).getUint32(16) : 0, h: b.length > 24 ? new DataView(b.buffer).getUint32(20) : 0 }; }, href);
  assert.equal((await size("icon-32.png")).w, 32);
  assert.deepEqual([(await size("apple-touch-icon.png")).w, (await size("apple-touch-icon.png")).h], [180, 180]);
  const manifest = await page.evaluate(async () => (await fetch("manifest.webmanifest")).json());
  assert.equal(manifest.name, "pyopia-web");
  assert.deepEqual(manifest.icons.map((i) => i.sizes), ["192x192", "512x512"]);
  for (const i of manifest.icons) assert.equal((await size(i.src)).w, Number(i.sizes.split("x")[0]), i.src);
  assert.equal((await page.evaluate(async () => (await fetch("logo.svg")).ok)), true);
  assertClean(p);
});

test("the theme button switches between light and dark, and the browser remembers the choice", { timeout: 60000 }, async () => {
  const p = await openPage(browser, site.url);
  const { page } = p;
  const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const theme = () => page.evaluate(() => document.documentElement.getAttribute("data-theme"));
  const first = await page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  const other = first === "dark" ? "light" : "dark";
  assert.equal(await theme(), null, "until chosen the page follows the system");
  const before = await bg();
  await page.click("#themebtn");
  assert.equal(await theme(), other);
  assert.notEqual(await bg(), before);
  await page.reload();
  assert.equal(await theme(), other, "kept after a reload");
  assert.match(await page.textContent("#themebtn"), first === "dark" ? /Dark/ : /Light/);
  await page.click("#themebtn");
  assert.equal(await theme(), first);
  assertClean(p);
});
