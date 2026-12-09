// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
// Draws the PNG icons in site/ from the circles of site/logo.svg, with Chromium from the browser tests' Playwright. Usage: node tools/make_icons.mjs
// The favicon and the page use logo.svg itself (rounded corners). The home-screen icons are square to the edge, because iOS and Android round or
// mask them, and their circles are drawn a little smaller so a mask does not cut them.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
const site = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "site");
const svg = fs.readFileSync(path.join(site, "logo.svg"), "utf8");
const circles = svg.match(/<circle [^>]*\/>/g).join("");
const flat = (inset) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#264653"/><g transform="translate(32 32) scale(${inset}) translate(-32 -32)">${circles}</g></svg>`;
const icons = [["icon-32.png", 32, svg], ["apple-touch-icon.png", 180, flat(0.92)], ["icon-192.png", 192, flat(0.92)], ["icon-512.png", 512, flat(0.92)]];
const browser = await chromium.launch();
for (const [name, size, markup] of icons) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${markup}`);
  fs.writeFileSync(path.join(site, name), await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } }));
  await page.close();
}
// the card shown when a link to the page or the repository is shared (1280 x 640, the size GitHub asks for)
const card = await browser.newPage({ viewport: { width: 1280, height: 640 } });
await card.setContent(`<style>html,body{margin:0}body{width:1280px;height:640px;background:#264653;color:#fff;font-family:"Noto Sans","DejaVu Sans",Arial,sans-serif;display:flex;align-items:center;padding:0 110px;box-sizing:border-box;gap:70px}
svg{width:260px;height:260px;flex:none}h1{font-size:96px;margin:0 0 14px}p{font-size:40px;margin:0;line-height:1.3;color:#e9f1f0}p+p{margin-top:22px;font-size:32px;color:#bcd3d0}</style>${svg}<div><h1>pyopia-web</h1><p>PyOPIA in your browser</p><p>Holograms and SilCam images. Nothing to install, and your images stay on your device.</p></div>`);
fs.writeFileSync(path.join(site, "preview.png"), await card.screenshot());
await browser.close();
console.log("wrote", icons.map((i) => i[0]).concat("preview.png").join(", "));
