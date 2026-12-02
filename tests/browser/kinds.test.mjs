// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
import test, { before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { chromium, serve, openPage, closePages, assertClean, text, FIXTURES } from "./helpers.mjs";

// "kinds" in profiles/index.json: one known kind locks the page to it. The page loads here without the engine, so these are quick.
let browser;
const servers = [];
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser.close(); servers.forEach((s) => s.close()); });
afterEach(closePages);

async function open(fixture, query = "") {
  const site = await serve(undefined, path.join(FIXTURES, fixture));
  servers.push(site);
  const p = await openPage(browser, site.url + query);
  await p.page.waitForFunction(() => document.querySelectorAll("#profilebtns button").length > 0 || !document.getElementById("profilemsg").hidden);
  const state = await p.page.evaluate(() => ({
    selectorHidden: document.getElementById("set-instrument-kind").closest("label").hidden,
    kind: document.getElementById("set-instrument-kind").value,
    accept: document.getElementById("picker").accept,
    classHidden: document.getElementById("classbox").hidden,
    buttons: [...document.querySelectorAll("#profilebtns button")].map((b) => b.textContent),
    message: document.getElementById("profilemsg").hidden ? "" : document.getElementById("profilemsg").textContent,
    visible: document.body.innerText,
  }));
  return { p, state };
}

test("a hologram-only page has no choice of images, takes only hologram files and shows no other wording", { timeout: 60000 }, async () => {
  const { p, state } = await open("kinds-holo");
  assert.equal(state.selectorHidden, true);
  assert.equal(state.kind, "holo");
  assert.equal(state.accept, ".pgm,.tif,.tiff,.png,.zip");
  assert.equal(state.classHidden, true);
  assert.deepEqual(state.buttons, ["PyOPIA sample data"]);
  assert.equal(state.message, "");
  assert.doesNotMatch(state.visible, /silcam/i);
  assertClean(p);
});

test("a hologram-only page refuses a profile for other images, and the choice stays hidden", { timeout: 60000 }, async () => {
  const { p, state } = await open("kinds-holo", "?profile=profiles/silcam.json");
  assert.deepEqual(state.buttons, ["PyOPIA sample data"]);
  assert.match(state.message, /silcam\.json: is for other images than this page offers/);
  assert.equal(state.selectorHidden, true);
  assert.equal(state.kind, "holo");
  assertClean(p);
});

test("a SilCam-only page is locked to SilCam images", { timeout: 60000 }, async () => {
  const { p, state } = await open("kinds-silcam");
  assert.equal(state.selectorHidden, true);
  assert.equal(state.kind, "silcam");
  assert.equal(state.accept, ".silc,.bsilc,.bmp,.zip");
  assert.equal(state.classHidden, false);
  assertClean(p);
});

test("two kinds, an empty list or an unknown kind leave the choice as it is, and the last two say why", { timeout: 60000 }, async () => {
  for (const [fixture, message] of [["kinds-both", ""], ["kinds-empty", /names no kind of images/], ["kinds-unknown", /names no kind of images/]]) {
    const { p, state } = await open(fixture);
    assert.equal(state.selectorHidden, false, fixture);
    assert.equal(state.kind, "holo", fixture);
    if (message) assert.match(state.message, message, fixture); else assert.equal(state.message, "", fixture);
    assertClean(p);
    await closePages();
  }
});
