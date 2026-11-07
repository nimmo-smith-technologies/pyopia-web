// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
"use strict";
// The settings the page offers: one entry per setting, grouped for the form. The page builds its form and its limits from this,
// and instrument profiles are checked against it, so a new setting is a new entry here and not new code.

(function (root) {
  // [key, label, unit, type, min, max, step, default, options]
  const SCHEMA = [
    ["Optics", [
      ["optics.pixel_um", "Pixel size", "µm", "number", 0.5, 50, 0.1, 4.4],
      ["optics.wavelength_nm", "Laser wavelength", "nm", "number", 200, 1500, 1, 658],
      ["optics.n", "Refractive index of the water", "", "number", 1, 2, 0.01, 1.33],
      ["optics.offset_mm", "Offset to the sample volume", "mm", "number", 0, 1000, 0.1, 27],
    ]],
    ["Depth", [
      ["depth.min_z", "Start depth", "mm", "number", 0, 1000, 0.1, 0],
      ["depth.max_z", "End depth", "mm", "number", 0, 1000, 0.1, 50],
      ["depth.step_z", "Step", "mm", "number", 0.05, 50, 0.05, 5],
    ]],
    ["Reconstruction", [
      ["recon.stack_clean", "Stack clean", "fraction", "number", 0, 1, 0.01, 0.02],
      ["recon.filter_option", "Frequency filter", "", "select", null, null, null, 2, [[0, "none"], [1, "zero frequency"], [2, "zero-frequency row and column"]]],
    ]],
    ["Focus", [
      ["focus.summary", "Stack summary", "", "select", null, null, null, "max_map", [["max_map", "maximum"], ["std_map", "standard deviation"]]],
      ["focus.threshold", "Detection threshold", "", "number", 0, 1, 0.01, 0.97],
      ["focus.function", "Focus measure", "", "select", null, null, null, "find_focus_sobel", [["find_focus_sobel", "Sobel (slower)"], ["find_focus_imax", "maximum intensity"]]],
      ["focus.merge_radius", "Merge adjacent particles", "px", "number", 0, 20, 1, 2],
      ["focus.increase_dof", "Increase depth of field", "", "check", null, null, null, false],
    ]],
    ["Segmentation", [
      ["segment.threshold", "Threshold", "", "number", 0, 1, 0.01, 0.97],
      ["segment.min_area", "Smallest particle", "px", "number", 1, 10000, 1, 12],
    ]],
    ["Background", [
      ["background.mode", "Method", "", "select", null, null, null, "accurate", [["accurate", "moving average"], ["fast", "moving average (fast)"], ["pass", "static, from the first files"], ["all", "static, from all the selected files"]]],
      ["background.window", "Files in the background", "", "number", 1, 200, 1, 5],
      ["background.divide", "Divide by the background", "", "check", null, null, null, false],
    ]],
    ["Outputs", [
      ["output.focused_images", "Keep the focused images", "", "check", null, null, null, true],
      ["output.autosave_every", "Autosave every (0 is off)", "files", "number", 0, 1000, 1, 5],
    ]],
    // written into the results file as its descriptive attributes; a blank one is recorded as NOT_SPECIFIED. For text, "max" is the length limit.
    ["About the data (optional)", [
      ["metadata.title", "Title", "", "text", null, 200, null, ""],
      ["metadata.project_name", "Project", "", "text", null, 100, null, ""],
      ["metadata.instrument", "Instrument", "", "text", null, 100, null, ""],
      ["metadata.station", "Station", "", "text", null, 100, null, ""],
      ["metadata.creator_name", "Creator", "", "text", null, 100, null, ""],
      ["metadata.creator_email", "Creator email", "", "text", null, 100, null, ""],
      ["metadata.creator_url", "Creator web address", "", "text", null, 200, null, ""],
      ["metadata.institution", "Institution", "", "text", null, 100, null, ""],
      ["metadata.license", "Licence for the results", "", "text", null, 200, null, ""],
    ]],
  ];

  const fields = [];
  for (const [, list] of SCHEMA) for (const f of list) fields.push({ key: f[0], label: f[1], unit: f[2], type: f[3], min: f[4], max: f[5], step: f[6], def: f[7], options: f[8] });

  const api = { SCHEMA, fields };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.pyopiaSchema = api;
})(typeof self !== "undefined" ? self : this);
