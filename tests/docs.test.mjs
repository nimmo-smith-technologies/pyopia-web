// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const schema = createRequire(import.meta.url)("../site/schema.js");

test("each section of settings links to PyOPIA's documentation, except the page's own outputs", () => {
  for (const [group] of schema.SCHEMA) {
    const url = schema.docsFor(group);
    if (group === "Outputs") assert.equal(url, null, group);
    else assert.match(url, /^https:\/\/pyopia\.readthedocs\.io\/en\/latest\/(api|notebooks\/\w+|_autosummary\/[\w.]+)\.html(#[\w.-]+)?$/, group);
  }
});
