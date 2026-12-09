// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
// Run with: node --test tests/
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const P = require("../site/profiles.js");
const schema = require("../site/schema.js");
const fields = [
  { key: "optics.pixel_um", type: "number", min: 0.5, max: 50 },
  { key: "depth.step_z", type: "number", min: 0.05, max: 50 },
  { key: "focus.function", type: "select", options: [["find_focus_sobel", "Sobel"], ["find_focus_imax", "maximum"]] },
  { key: "focus.increase_dof", type: "check" },
  { key: "metadata.instrument", type: "text", max: 100 },
];
const instrument = (over) => ({ kind: "instrument", id: "demo", label: "Demo", settings: { "optics.pixel_um": 3 }, ...over });
const BASE = "https://example.org/pyopia-web/";

test("the shipped profiles and index are valid", () => {
  const index = JSON.parse(readFileSync(new URL("../site/profiles/index.json", import.meta.url), "utf8"));
  assert.deepEqual(index.instruments, ["sample.json", "silcam.json"]);
  for (const file of index.instruments) {
    const profile = JSON.parse(readFileSync(new URL("../site/profiles/" + file, import.meta.url), "utf8"));
    const v = P.validateInstrument(profile, schema.fields);
    assert.equal(v.ok, true, `${file}: ${v.errors.join("; ")}`);
    assert.deepEqual(v.ignored, [], file);
    assert.ok(profile.settings["instrument.kind"], `${file} says what kind of images it is for`);
  }
});

test("an instrument profile is accepted, and unknown settings are ignored and listed", () => {
  const v = P.validateInstrument(instrument({ settings: { "optics.pixel_um": 3, "mystery.key": 1 } }), fields);
  assert.equal(v.ok, true);
  assert.deepEqual(v.ignored, ["mystery.key"]);
  assert.deepEqual(v.profile.settings, { "optics.pixel_um": 3 });
});

test("values outside the schema limits, of the wrong type or not in a list are rejected", () => {
  for (const settings of [{ "optics.pixel_um": 0.1 }, { "optics.pixel_um": "3" }, { "depth.step_z": 51 }, { "focus.function": "nope" }, { "focus.increase_dof": 1 }]) {
    const v = P.validateInstrument(instrument({ settings }), fields);
    assert.equal(v.ok, false, JSON.stringify(settings));
  }
});

test("a profile may name its button, in up to 40 characters of text", () => {
  assert.equal(P.validateInstrument(instrument({ button: "Use the lab settings" }), fields).profile.button, "Use the lab settings");
  assert.equal(P.validateInstrument(instrument(), fields).profile.button, "", "without it the page keeps its own wording");
  for (const v of ["", "x".repeat(41), 5, ["a"]]) assert.equal(P.validateInstrument(instrument({ button: v }), fields).ok, false, JSON.stringify(v));
});

test("text settings are accepted when plain and within their length, and rejected otherwise", () => {
  const ok = P.validateInstrument(instrument({ settings: { "metadata.instrument": "Rig 7" } }), fields);
  assert.equal(ok.ok, true);
  assert.equal(ok.profile.settings["metadata.instrument"], "Rig 7");
  for (const v of ["x".repeat(101), "bell\u0007", 5]) assert.equal(P.validateInstrument(instrument({ settings: { "metadata.instrument": v } }), fields).ok, false);
});

test("malformed profiles give readable errors and never throw", () => {
  for (const bad of [null, [], "text", 5, {}, { kind: "instrument" }, instrument({ id: "Bad Id" }), instrument({ label: "" }), instrument({ settings: [] })]) {
    const v = P.validateInstrument(bad, fields);
    assert.equal(v.ok, false);
    assert.ok(v.errors.length && v.errors.every((e) => typeof e === "string"));
  }
});

test("file name patterns need the named groups and a valid expression", () => {
  const ok = { pattern: "^img_(?<date>\\d{8})_(?<time>\\d{6})\\.pgm$", time: "date+time" };
  assert.equal(P.validateInstrument(instrument({ filenames: [ok] }), fields).ok, true);
  for (const f of [{ pattern: "^img_(\\d{8})$", time: "date+time" }, { pattern: "([", time: "date+time" }, { pattern: ok.pattern, time: "date+time+ms" }, { pattern: ok.pattern, time: "other" }, { pattern: "x".repeat(201), time: "date+time" }]) {
    assert.equal(P.validateInstrument(instrument({ filenames: [f] }), fields).ok, false, JSON.stringify(f).slice(0, 80));
  }
});

test("recording times come from profile patterns first and PyOPIA's own pattern after", () => {
  const v = P.validateInstrument(instrument({ filenames: [{ pattern: "^f_(?<date>\\d{8})T(?<time>\\d{6})_(?<ms>\\d{3})ms\\.tiff?$", time: "date+time+ms" }] }), fields);
  const e = v.profile.filenames;
  assert.equal(P.timeFromName("f_20260105T120000_250ms.tiff", e), Date.UTC(2026, 0, 5, 12, 0, 0) / 1000 + 0.25);
  assert.equal(P.timeFromName("D20260105T120000.500000.pgm", e), Date.UTC(2026, 0, 5, 12, 0, 0) / 1000 + 0.5);
  assert.equal(P.timeFromName("D20260105T120000.png", []), Date.UTC(2026, 0, 5, 12, 0, 0) / 1000);
  assert.equal(P.timeFromName("holo_001.pgm", e), null);
  assert.equal(P.timeFromName("D20260231T120000.pgm", []), null);       // there is no 31 February
  assert.equal(P.timeFromName("D20261301T120000.pgm", []), null);
});

test("a brand profile: title, logo in the page's folder and hex colours", () => {
  const v = P.validateBrand({ kind: "brand", title: "Acme", logo: "assets/logo.svg", colors: { heading: "#0A5CAD" }, dark_colors: { bg: "#101010" } }, BASE);
  assert.equal(v.ok, true, v.errors.join("; "));
  assert.equal(v.brand.logo, BASE + "assets/logo.svg");
  assert.equal(v.brand.light.heading, "#0a5cad");
  const css = P.brandCss(v.brand);
  assert.match(css, /--heading: #0a5cad;/);
  assert.match(css, /prefers-color-scheme: dark/);
});

test("a brand profile cannot reach another origin or folder, or inject style", () => {
  const logos = ["https://evil.example/x.svg", "//evil.example/x.svg", "/abs/x.svg", "../x.svg", "a/../../x.svg", "data:image/svg+xml,<svg/>", "javascript:alert(1)", "x.svg?x=1", "x.gif", "x.svg\\y"];
  for (const logo of logos) assert.equal(P.validateBrand({ kind: "brand", logo }, BASE).ok, false, logo);
  for (const colors of [{ heading: "red" }, { heading: "#fff" }, { heading: "#123456; background: url(//evil)" }, { heading: "url(x)" }, { "bad-key": "#123456" }, { heading: 5 }]) {
    assert.equal(P.validateBrand({ kind: "brand", colors }, BASE).ok, false, JSON.stringify(colors));
  }
  assert.equal(P.validateBrand({ kind: "brand", title: "x".repeat(61) }, BASE).ok, false);
  assert.equal(P.validateBrand(null, BASE).ok, false);
});

test("a profile named in the address must be a .json file in the page's folder", () => {
  assert.equal(P.profileUrl("profiles/a.json", BASE), BASE + "profiles/a.json");
  for (const v of ["https://evil.example/a.json", "//evil.example/a.json", "../a.json", "/a.json", "a.txt", "a.json?x=1", "a/../../b.json", 7, null]) {
    assert.equal(P.profileUrl(v, BASE), null, String(v));
  }
});

test("kinds in the index: one known kind locks the page, anything else leaves the choice and says why", () => {
  assert.deepEqual(P.allowedKinds(undefined), { lock: null, problem: null });
  assert.deepEqual(P.allowedKinds(["holo"]), { lock: "holo", problem: null });
  assert.deepEqual(P.allowedKinds(["silcam", "silcam"]), { lock: "silcam", problem: null });
  assert.deepEqual(P.allowedKinds(["holo", "silcam"]), { lock: null, problem: null });
  assert.equal(P.allowedKinds(["holo", "other"]).lock, "holo");
  assert.match(P.allowedKinds(["holo", "other"]).problem, /not known here.*other/);
  for (const bad of [[], ["other"], "holo", { holo: true }, 3]) {
    const r = P.allowedKinds(bad);
    assert.equal(r.lock, null);
    assert.ok(r.problem, JSON.stringify(bad));
  }
});

test("hide in the index: known blocks are left out, unknown names and a value that is not a list are ignored and reported", () => {
  assert.deepEqual(P.hiddenBlocks(undefined), { hide: [], problem: null });
  assert.deepEqual(P.hiddenBlocks([]), { hide: [], problem: null });
  assert.deepEqual(P.hiddenBlocks(["exampledata", "exampledata"]), { hide: ["exampledata"], problem: null });
  const some = P.hiddenBlocks(["exampledata", "other"]);
  assert.deepEqual(some.hide, ["exampledata"]);
  assert.match(some.problem, /not known here.*other/);
  for (const bad of ["exampledata", { exampledata: true }, 3]) {
    const r = P.hiddenBlocks(bad);
    assert.deepEqual(r.hide, []);
    assert.ok(r.problem, JSON.stringify(bad));
  }
});
