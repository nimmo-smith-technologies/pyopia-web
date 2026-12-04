# Security

pyopia-web runs in your browser and works on files you choose on your own device. It has no server component.

## Reporting a vulnerability

Use GitHub's private vulnerability reporting: open the Security tab of this repository and choose "Report a vulnerability".
Please do not open a public issue for a security problem. Include the browser, device, the steps, and what you expected.

## What is in place

- Input files, archives, file names and profile files are treated as untrusted. Profiles hold data only and run no code.
- The site serves all of its own resources and loads nothing from other origins. A profile may name only files in the page's folder.
- Zip files are read in pieces. A zip may hold up to 65,534 entries, one image up to 256 MB, and the images of all the zips chosen
  up to 32 GB. Encrypted zips are refused. The entry count is checked before the zip is opened.
- Holograms must be 8-bit grey images. SilCam images must be 8-bit colour: a `.silc` or `.bsilc` file is a NumPy array whose header is
  checked first (8-bit, the shape its suffix needs, a sane size, exactly as long as the header says) and nothing in it is run; a bitmap must be 8-bit
  colour. A file that fails is skipped with the reason. Every file name is cleaned before it is used inside the results zip. In CSV files a
  name that a spreadsheet would run as a formula gets a leading quote.
- A classifier model (a `.keras` file) is read as data and computed with NumPy: Keras and TensorFlow are not used, and a model with a layer or
  setting the page does not compute is refused.
- Saved run state is plain data (CSV), not Python pickles.
- The page sets a Content-Security-Policy that allows scripts, workers, styles, images and connections from its own origin only (and no
  inline scripts, inline styles or JavaScript `eval`; `wasm-unsafe-eval` is allowed because the engine is WebAssembly). GitHub Pages cannot send headers, so it is set in a `<meta>` tag.
- The build checks every download (the Pyodide release, the pyopia-nst wheel from its GitHub release and each PyPI wheel) against a
  SHA-256 pinned in `tools/bundle.json`, and CI checks that pin against the release's published checksums. The scripts carry the build version
  in their addresses, so a new build is not hidden by a cached copy.

## Planned

- The first tagged release (v0.1.0) with a checksummed archive. The workflow that builds it is in place; no release has been made yet.

The threat model and decisions will be recorded in `docs/decisions/`.
