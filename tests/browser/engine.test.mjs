// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
import test, { before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, openPage, closePages, assertClean, loadEngine, text } from "./helpers.mjs";

let site, browser;
before(async () => { site = await serve(); browser = await chromium.launch(); });
after(async () => { await browser.close(); site.close(); });
afterEach(closePages);                                    // a finished test frees its pages and their memory

test("the panels are inert until the engine has loaded, then it loads from the page's own origin", { timeout: 300000 }, async () => {
  const p = await openPage(browser, site.url);
  const { page } = p;
  assert.equal(await page.evaluate(() => document.getElementById("gated").inert), true);
  assert.equal(await page.evaluate(() => document.getElementById("process").disabled), true);
  assert.match(await text(page, "#enginestate"), /Not loaded/);
  await loadEngine(page);
  assert.equal(await page.evaluate(() => document.getElementById("gated").inert), false);
  assert.equal(await page.evaluate(() => document.getElementById("process").disabled), false);
  assert.match(await text(page, "#enginestate"), /PyOPIA 2\.20\.0\.2 ready/);
  assert.match(await text(page, "#timings"), /Pyodide|Libraries.*Python 3\.14/);
  assert.match(await text(page, "#buildinfo"), /Pyodide 314\.0\.7.*pyopia-nst 2\.20\.0\.2 wheel, SHA-256 4b8694738d34/);
  assertClean(p);
});

test("the page works at phone width: no horizontal scroll, and the repository link comes first", { timeout: 60000 }, async () => {
  for (const width of [320, 390]) {
    const p = await openPage(browser, site.url, { width });
    const { scroll, client, first } = await p.page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth, first: document.querySelector("a").href }));
    assert.equal(scroll, client);
    assert.equal(first, "https://github.com/nimmo-smith-technologies/pyopia-web");
    assertClean(p);
    await p.context.close();
  }
});
