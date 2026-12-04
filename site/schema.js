// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
"use strict";
// The settings the page offers: one entry per setting, grouped for the form. The page builds its form and its limits from this,
// and instrument profiles are checked against it, so a new setting is a new entry here and not new code.

(function (root) {
  // [key, label, unit, type, min, max, step, default, options, extra]
  // extra: {for: the kinds of images the setting applies to (both when absent), defs: the default for a kind where it differs}
  const HOLO = { for: ["holo"] }, SIL = { for: ["silcam"] };
  const SCHEMA = [
    ["Instrument", [
      ["instrument.kind", "Images from", "", "select", null, null, null, "holo", [["holo", "Holograms"], ["silcam", "SilCam images"]]],
    ]],
    ["Optics", [
      ["optics.pixel_um", "Pixel size", "µm", "number", 0.5, 100, 0.1, 4.4, null, { defs: { silcam: 28 } }],
      ["optics.wavelength_nm", "Laser wavelength", "nm", "number", 200, 1500, 1, 658, null, HOLO],
      ["optics.n", "Refractive index of the water", "", "number", 1, 2, 0.01, 1.33, null, HOLO],
      ["optics.offset_mm", "Offset to the sample volume", "mm", "number", 0, 1000, 0.1, 27, null, HOLO],
      ["optics.path_length_mm", "Path length of the sample volume", "mm", "number", 1, 1000, 1, 40, null, SIL],
    ]],
    ["Depth", [
      ["depth.min_z", "Start depth", "mm", "number", 0, 1000, 0.1, 0, null, HOLO],
      ["depth.max_z", "End depth", "mm", "number", 0, 1000, 0.1, 50, null, HOLO],
      ["depth.step_z", "Step", "mm", "number", 0.05, 50, 0.05, 5, null, HOLO],
    ]],
    ["Reconstruction", [
      ["recon.stack_clean", "Stack clean", "fraction", "number", 0, 1, 0.01, 0.02, null, HOLO],
      ["recon.dtype", "Precision", "", "select", null, null, null, "float32", [["float32", "single (about half the memory, faster)"], ["float64", "double (PyOPIA's own default)"]], HOLO],
      ["recon.filter_option", "Frequency filter", "", "select", null, null, null, 2, [[0, "none"], [1, "zero frequency"], [2, "zero-frequency row and column"]], HOLO],
    ]],
    ["Focus", [
      ["focus.summary", "Stack summary", "", "select", null, null, null, "max_map", [["max_map", "maximum"], ["std_map", "standard deviation"]], HOLO],
      ["focus.threshold", "Detection threshold", "", "number", 0, 1, 0.01, 0.97, null, HOLO],
      ["focus.function", "Focus measure", "", "select", null, null, null, "find_focus_sobel", [["find_focus_sobel", "Sobel (slower)"], ["find_focus_imax", "maximum intensity"]], HOLO],
      ["focus.merge_radius", "Merge adjacent particles", "px", "number", 0, 20, 1, 2, null, HOLO],
      ["focus.increase_dof", "Increase depth of field", "", "check", null, null, null, false, null, HOLO],
    ]],
    ["Segmentation", [
      ["segment.threshold", "Threshold", "", "number", 0, 1, 0.01, 0.97, null, { defs: { silcam: 0.85 } }],
      ["segment.min_area", "Smallest particle", "px", "number", 1, 10000, 1, 12],
    ]],
    ["Background", [
      ["background.mode", "Method", "", "select", null, null, null, "accurate", [["accurate", "moving average"], ["fast", "moving average (fast)"], ["centred", "moving average, centred"], ["pass", "static, from the first files"], ["all", "static, from all the files"], ["none", "none (no correction)"]]],
      ["background.window", "Files in the background", "", "number", 1, 200, 1, 5],
      ["background.divide", "Divide by the background", "", "check", null, null, null, false, null, { defs: { silcam: true } }],
    ]],
    ["Outputs", [
      ["output.focused_images", "Keep the focused images", "", "check", null, null, null, true, null, HOLO],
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
      // not written into the results file: the start of the suggested name when saving, to which the file number range is added
      ["metadata.output_stem", "Output file name (start of the name when saving)", "", "text", null, 100, null, ""],
    ]],
  ];

  // Where PyOPIA's own documentation explains a section of settings: a path under DOCS_BASE, to the class that takes them or, where several
  // classes share a section, to the page it belongs to. Outputs are this page's own and have none.
  const DOCS_BASE = "https://pyopia.readthedocs.io/en/latest/";
  const SECTION_DOCS = {
    "Instrument": "notebooks/toml_config.html#main-components-of-the-config",
    "Optics": "api.html#pyopia.instrument.holo.Initial",
    "Depth": "api.html#pyopia.instrument.holo.Initial",
    "Reconstruction": "api.html#pyopia.instrument.holo.Reconstruct",
    "Focus": "api.html#pyopia.instrument.holo.Focus",
    "Segmentation": "api.html#pyopia.process.Segment",
    "Background": "notebooks/background_correction.html",
    "About the data (optional)": "_autosummary/pyopia.metadata.html",
  };
  const docsFor = (group) => (SECTION_DOCS[group] ? DOCS_BASE + SECTION_DOCS[group] : null);

  const fields = [];
  for (const [, list] of SCHEMA) {
    for (const f of list) {
      const extra = f[9] || {};
      fields.push({ key: f[0], label: f[1], unit: f[2], type: f[3], min: f[4], max: f[5], step: f[6], def: f[7], options: f[8], kinds: extra.for || ["holo", "silcam"], defs: extra.defs || {} });
    }
  }
  // a setting's default for a kind of images
  const defaultFor = (f, kind) => (kind in f.defs ? f.defs[kind] : f.def);

  const api = { SCHEMA, fields, defaultFor, docsFor };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.pyopiaSchema = api;
})(typeof self !== "undefined" ? self : this);
