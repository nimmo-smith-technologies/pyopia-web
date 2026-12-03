// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
// Light or dark theme. Until the visitor chooses, the page follows the system; the choice is kept in this browser only.
(function () {
  const root = document.documentElement;
  const KEY = "pyopia-web-theme";
  const media = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  let chosen = null;
  try { chosen = localStorage.getItem(KEY); } catch (e) { /* storage blocked: follow the system */ }
  if (chosen !== "light" && chosen !== "dark") chosen = null;
  if (chosen) root.setAttribute("data-theme", chosen);

  const effective = () => chosen || (media && media.matches ? "dark" : "light");

  function sync() {
    const button = document.getElementById("themebtn");
    const dark = effective() === "dark";
    if (button) {
      button.textContent = dark ? "Light theme" : "Dark theme";
      button.setAttribute("aria-label", dark ? "Switch to the light theme" : "Switch to the dark theme");
    }
    for (const meta of document.querySelectorAll('meta[name="theme-color"]')) meta.removeAttribute("media");
    const metas = document.querySelectorAll('meta[name="theme-color"]');
    if (metas.length) {
      for (let i = 1; i < metas.length; i++) metas[i].remove();
      metas[0].setAttribute("content", getComputedStyle(root).getPropertyValue("--bg").trim() || (dark ? "#14171c" : "#f6f7f9"));
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    const button = document.getElementById("themebtn");
    if (button) button.addEventListener("click", () => {
      chosen = effective() === "dark" ? "light" : "dark";
      root.setAttribute("data-theme", chosen);
      try { localStorage.setItem(KEY, chosen); } catch (e) { /* not kept */ }
      sync();
    });
    sync();
  });
  if (media && media.addEventListener) media.addEventListener("change", () => { if (!chosen) sync(); });
})();
