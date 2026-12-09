// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
"use strict";
// Profiles are data files that set defaults for the page. There are two kinds, each validated here and applied by analysis.js:
//   instrument profile: {kind: "instrument", id, label, note?, settings?, filenames?}  settings for one data source and how its file names carry the time
//   brand profile:      {kind: "brand", title?, logo?, colors?, dark_colors?}          a title, a logo from this folder and colour values
// Profiles hold data only. Nothing in a profile is run as code, and a brand profile can load nothing from another origin.
// The file name patterns are regular expressions written by whoever hosts the site, so profile files are trusted as part of the site.

(function (root) {
  const COLOR_KEYS = ["bg", "card", "text", "muted", "line", "heading", "accent", "accent-text", "bad"];
  const HEX = /^#[0-9a-fA-F]{6}$/;
  const ID = /^[a-z0-9][a-z0-9_-]{0,39}$/;
  const LOGO = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*\.(?:svg|png|jpe?g|webp)$/i;
  const PROFILE_FILE = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*\.json$/i;
  const TIME_KINDS = ["date+time", "date+time+ms"];
  const text = (v, max) => typeof v === "string" && v.length > 0 && v.length <= max;

  // PyOPIA's own pattern: D<yyyymmdd>T<hhmmss>[.<fraction>].<ext>
  const BUILTIN = { re: /^D(?<date>\d{8})T(?<time>\d{6})(?:\.(?<frac>\d{1,6}))?\.(?:tiff?|png|pgm|silc|bsilc|bmp)$/i, time: "date+time+frac" };

  function utcSeconds(date, time) {
    const y = +date.slice(0, 4), mo = +date.slice(4, 6), d = +date.slice(6, 8), h = +time.slice(0, 2), mi = +time.slice(2, 4), s = +time.slice(4, 6);
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 60) return null;
    const t = Date.UTC(y, mo - 1, d, h, mi, s);
    return new Date(t).getUTCDate() === d ? t / 1000 : null;       // refuses 31 February and the like
  }

  // the recording time (UTC, seconds) in a file name, from the profile's patterns in order and then PyOPIA's own; null if none matches
  function timeFromName(name, entries) {
    for (const e of [...(entries || []), BUILTIN]) {
      const m = e.re.exec(name);
      if (!m || !m.groups) continue;
      const t = utcSeconds(m.groups.date, m.groups.time);
      if (t == null) continue;
      if (e.time === "date+time+ms") return t + (m.groups.ms ? Number(m.groups.ms) / 1000 : 0);
      if (e.time === "date+time+frac") return t + (m.groups.frac ? Number("0." + m.groups.frac) : 0);
      return t;
    }
    return null;
  }

  // fields: [{key, type, min, max, options}] as the page builds them from its settings schema
  function validateInstrument(p, fields) {
    const errors = [], ignored = [], settings = {}, filenames = [];
    if (!p || typeof p !== "object" || Array.isArray(p)) return { ok: false, errors: ["the file is not a JSON object"], ignored };
    if (p.kind !== "instrument") errors.push('"kind" must be "instrument"');
    if (typeof p.id !== "string" || !ID.test(p.id)) errors.push('"id" must be 1 to 40 lower-case letters, digits, "-" or "_"');
    if (!text(p.label, 60)) errors.push('"label" must be text of up to 60 characters');
    if (p.note != null && !text(p.note, 300)) errors.push('"note" must be text of up to 300 characters');
    if (p.button != null && !text(p.button, 40)) errors.push('"button" must be text of up to 40 characters');
    const byKey = new Map(fields.map((f) => [f.key, f]));
    if (p.settings != null && (typeof p.settings !== "object" || Array.isArray(p.settings))) errors.push('"settings" must be an object');
    else for (const [k, v] of Object.entries(p.settings || {})) {
      const f = byKey.get(k);
      if (!f) { ignored.push(k); continue; }
      if (f.type === "number") {
        if (typeof v !== "number" || !Number.isFinite(v) || v < f.min || v > f.max) errors.push(`${k} must be a number from ${f.min} to ${f.max}`);
        else settings[k] = v;
      } else if (f.type === "check") {
        if (typeof v !== "boolean") errors.push(`${k} must be true or false`); else settings[k] = v;
      } else if (f.type === "text") {
        if (typeof v !== "string" || v.length > f.max || /[\u0000-\u001f\u007f]/.test(v)) errors.push(`${k} must be plain text of up to ${f.max} characters`); else settings[k] = v;
      } else if (!f.options.some(([o]) => String(o) === String(v))) errors.push(`${k} must be one of ${f.options.map(([o]) => o).join(", ")}`);
      else settings[k] = v;
    }
    if (p.filenames != null && (!Array.isArray(p.filenames) || p.filenames.length > 10)) errors.push('"filenames" must be a list of up to 10 entries');
    else (p.filenames || []).forEach((e, i) => {
      const where = `filenames[${i}]`;
      if (!e || typeof e !== "object" || !text(e.pattern, 200) || !TIME_KINDS.includes(e.time)) { errors.push(`${where} needs a "pattern" (up to 200 characters) and "time" of ${TIME_KINDS.join(" or ")}`); return; }
      let re;
      try { re = new RegExp(e.pattern, "i"); } catch (err) { errors.push(`${where}: the pattern is not a valid regular expression`); return; }
      const groups = ["date", "time", ...(e.time === "date+time+ms" ? ["ms"] : [])];
      const missing = groups.filter((g) => !e.pattern.includes(`(?<${g}>`));
      if (missing.length) errors.push(`${where}: the pattern needs the named groups ${missing.join(", ")}`);
      else filenames.push({ re, time: e.time });
    });
    return errors.length ? { ok: false, errors, ignored } : { ok: true, profile: { id: p.id, label: p.label, note: p.note || "", button: p.button || "", settings, filenames }, errors, ignored };
  }

  // pageBase: the absolute URL of the folder holding the page; the logo must lie inside it
  function validateBrand(p, pageBase) {
    const errors = [], brand = { title: "", logo: "", light: {}, dark: {} };
    if (!p || typeof p !== "object" || Array.isArray(p)) return { ok: false, errors: ["the file is not a JSON object"] };
    if (p.kind !== "brand") errors.push('"kind" must be "brand"');
    if (p.title != null) { if (text(p.title, 60)) brand.title = p.title; else errors.push('"title" must be text of up to 60 characters'); }
    if (p.logo != null) {
      let url = null;
      if (typeof p.logo === "string" && p.logo.length <= 100 && LOGO.test(p.logo) && !p.logo.split("/").includes("..")) {
        try { url = new URL(p.logo, pageBase).href; } catch (e) { url = null; }
      }
      if (url && url.startsWith(pageBase)) brand.logo = url;
      else errors.push('"logo" must be an svg, png, jpg or webp file in the same folder as the page, such as "logo.svg"');
    }
    for (const [field, target] of [["colors", brand.light], ["dark_colors", brand.dark]]) {
      if (p[field] == null) continue;
      if (typeof p[field] !== "object" || Array.isArray(p[field])) { errors.push(`"${field}" must be an object`); continue; }
      for (const [k, v] of Object.entries(p[field])) {
        if (!COLOR_KEYS.includes(k)) errors.push(`${field}.${k} is not a colour the page uses (${COLOR_KEYS.join(", ")})`);
        else if (typeof v !== "string" || !HEX.test(v)) errors.push(`${field}.${k} must be a colour like #1a2b3c`);
        else target[k] = v.toLowerCase();
      }
    }
    return errors.length ? { ok: false, errors } : { ok: true, brand, errors };
  }

  // the style rules for validated colours (only validated values reach this)
  function brandCss(brand) {
    const decl = (c) => Object.entries(c).map(([k, v]) => `--${k}: ${v};`).join(" ");
    let css = "";
    if (Object.keys(brand.light).length) css += `:root { ${decl(brand.light)} }\n`;
    if (Object.keys(brand.dark).length) css += `@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { ${decl(brand.dark)} } }\n:root[data-theme="dark"] { ${decl(brand.dark)} }\n`;
    return css;
  }

  // a profile file named in the address (?profile=...) must be a .json file in the page's own folder
  function profileUrl(value, pageBase) {
    if (typeof value !== "string" || value.length > 100 || !PROFILE_FILE.test(value) || value.split("/").includes("..")) return null;
    try { const u = new URL(value, pageBase).href; return u.startsWith(pageBase) ? u : null; } catch (e) { return null; }
  }

  // "kinds" in profiles/index.json lists the kinds of images the page offers. One known kind locks the page to it; a list of
  // several, or no usable list, leaves the choice as it is. Returns {lock: the kind or null, problem: text or null}.
  const IMAGE_KINDS = ["holo", "silcam"];
  function allowedKinds(value) {
    if (value == null) return { lock: null, problem: null };
    if (!Array.isArray(value)) return { lock: null, problem: '"kinds" in the index must be a list, so it is ignored' };
    const known = IMAGE_KINDS.filter((k) => value.includes(k)), unknown = value.filter((k) => !IMAGE_KINDS.includes(k));
    if (!known.length) return { lock: null, problem: '"kinds" in the index names no kind of images this page offers, so it is ignored' };
    return { lock: known.length === 1 ? known[0] : null, problem: unknown.length ? `"kinds" in the index names kinds that are not known here and were ignored: ${unknown.map((k) => String(k).slice(0, 30)).join(", ")}` : null };
  }

  // "hide" in profiles/index.json lists the blocks of the page to leave out. Unknown names, and a value that is not a list, are ignored and reported.
  const BLOCKS = ["exampledata"];
  function hiddenBlocks(value) {
    if (value == null) return { hide: [], problem: null };
    if (!Array.isArray(value)) return { hide: [], problem: '"hide" in the index must be a list, so it is ignored' };
    const hide = BLOCKS.filter((b) => value.includes(b)), unknown = value.filter((b) => !BLOCKS.includes(b));
    return { hide, problem: unknown.length ? `"hide" in the index names blocks that are not known here and were ignored: ${unknown.map((b) => String(b).slice(0, 30)).join(", ")}` : null };
  }

  const api = { allowedKinds, hiddenBlocks, BLOCKS, validateInstrument, validateBrand, brandCss, timeFromName, profileUrl, PROFILE_FILE, COLOR_KEYS };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.pyopiaProfiles = api;
})(typeof self !== "undefined" ? self : this);
