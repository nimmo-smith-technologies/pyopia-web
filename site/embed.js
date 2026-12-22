// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
"use strict";
// Embedded use. A page that shows this one in a frame at the same address (an application with a Process tab, for example) adds ?embed=1 to
// the address. The page then leaves out its own title bar, takes the host's colours and reports its height, and the host can hand it settings
// and files. Messages are accepted only from the page that holds the frame, at this page's own origin, and settings only from the list the page
// offers; nothing is sent anywhere else. Without ?embed=1 this file does nothing.
//
// To the host (all {type: "pyopia-web:..."}):  ready  when the page can take messages;  height  {height} of the page, in pixels.
// From the host:
//   theme     {scheme: "light" | "dark", colors: {bg, card, text, muted, line, heading, accent, accent-hover, accent-text, bad: "#rrggbb"}}
//   settings  {settings: {"optics.pixel_um": 3, ...}}  the setting keys of schema.js; the kind of images ("instrument.kind") is set first
//   files     {files: [File, ...]}  chosen as if with Choose files; loads the engine first when it is not loaded
(function () {
  if (new URLSearchParams(location.search).get("embed") !== "1" || window.parent === window) return;
  const $ = (id) => document.getElementById(id);
  const root = document.documentElement, host = window.parent;
  root.classList.add("embedded");

  const COLORS = ["bg", "card", "text", "muted", "line", "heading", "accent", "accent-hover", "accent-text", "bad"];
  const HEX = /^#[0-9a-fA-F]{6}$/;
  const tell = (type, extra) => host.postMessage({ type: "pyopia-web:" + type, ...(extra || {}) }, location.origin);

  function theme(m) {
    if (m.scheme === "light" || m.scheme === "dark") root.setAttribute("data-theme", m.scheme);
    for (const [k, v] of Object.entries(m.colors || {})) if (COLORS.includes(k) && typeof v === "string" && HEX.test(v)) root.style.setProperty("--" + k, v);
  }

  let lastSettings = null;                // the settings last given: choosing files of a kind resets the settings to that kind's defaults, so they are given again after
  const fieldFor = (key) => window.pyopiaSchema.fields.find((f) => f.key === key);
  function settings(m) {
    lastSettings = m;
    const given = m.settings && typeof m.settings === "object" ? m.settings : {};
    const keys = Object.keys(given).filter((k) => fieldFor(k));
    keys.sort((a, b) => (b === "instrument.kind") - (a === "instrument.kind"));          // the kind first: changing it resets the defaults that differ by kind
    for (const k of keys) {
      const f = fieldFor(k), inp = $("set-" + k.replace(".", "-")), v = given[k];
      if (!inp) continue;
      if (f.type === "check") inp.checked = v === true;
      else if (f.type === "number") { if (typeof v !== "number" || !isFinite(v)) continue; inp.value = String(v); }
      else if (f.type === "text") { if (typeof v !== "string") continue; inp.value = v.slice(0, f.max); }
      else { if (!f.options.some(([o]) => String(o) === String(v))) continue; inp.value = String(v); }
      inp.dispatchEvent(new Event("input", { bubbles: true }));
      inp.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }

  async function files(m) {
    const list = Array.isArray(m.files) ? m.files.filter((f) => f instanceof File) : [];
    if (!list.length) return;
    if ($("gated").inert) {                                                              // the engine first: the files are read by it
      $("load").click();
      for (let i = 0; i < 1200 && $("gated").inert; i++) await new Promise((r) => setTimeout(r, 250));
      if ($("gated").inert) return;
    }
    const dt = new DataTransfer();
    for (const f of list) dt.items.add(f);
    const info = $("localinfo"), before = info.textContent;
    const settled = new Promise((resolve) => {                // the page words what it found as it reads the files: wait for it to go quiet
      let timer = null;
      const watch = new MutationObserver(() => {
        if (info.textContent === before) return;
        clearTimeout(timer);
        timer = setTimeout(() => { watch.disconnect(); resolve(); }, 1500);
      });
      watch.observe(info, { childList: true, characterData: true, subtree: true });
      setTimeout(() => { watch.disconnect(); resolve(); }, 120000);
    });
    $("picker").files = dt.files;
    $("picker").dispatchEvent(new Event("change", { bubbles: true }));
    await settled;
    if (lastSettings) settings(lastSettings);
  }

  window.addEventListener("message", (e) => {
    if (e.source !== host || e.origin !== location.origin || !e.data || typeof e.data.type !== "string") return;
    if (e.data.type === "pyopia-web:theme") theme(e.data);
    else if (e.data.type === "pyopia-web:settings") settings(e.data);
    else if (e.data.type === "pyopia-web:files") files(e.data).catch(() => {});
  });

  let last = 0;
  const report = () => {
    const h = Math.ceil(root.getBoundingClientRect().height);
    if (h !== last) { last = h; tell("height", { height: h }); }
  };
  new ResizeObserver(report).observe(root);
  window.addEventListener("load", () => { tell("ready"); report(); });
})();
