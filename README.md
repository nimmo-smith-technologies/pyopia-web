# pyopia-web

[PyOPIA](https://github.com/SINTEF/pyopia) in your browser. No server, no Docker, no install. The analysis runs on your own
device in [Pyodide](https://pyodide.org) (Python compiled to WebAssembly), and your images stay on it.

The analysis engine is [pyopia-nst](https://github.com/nimmo-smith-technologies/pyopia-nst), a build of PyOPIA based on
[SINTEF's PyOPIA](https://github.com/SINTEF/pyopia) 2.20.0. The page shows the exact version and wheel hash it runs.

A light companion to [pyopia-gui](https://github.com/nimmo-smith-technologies/pyopia-gui), which runs PyOPIA through Docker and
suits large jobs. Use pyopia-web for quick looks, checking settings, teaching, and laptops, tablets and phones.

Live site (planned): https://nimmosmith.co.uk/pyopia-web/

## Status

Early prototype. The page runs PyOPIA in Pyodide 314.0.7, and its browser tests compare the particle results with native Python on PyOPIA's sample holograms.

## What it does

- Loads the analysis engine once; the browser caches it.
- Sets PyOPIA's holography or SilCam parameters from a form.
- Processes PGM, PNG and TIFF holograms, or SilCam images (`.silc`, `.bsilc`, `.bmp`), or zips of them, with progress and resume.
- Optionally classifies SilCam particles with a PyOPIA classifier model, without TensorFlow.
- Saves a zip with the particle table, size distribution, PyOPIA NetCDF statistics, particle images, settings and software versions, under a name you choose, in a save dialog where the browser has one.
- Shows the size distribution on log-log axes and makes montages of the particles.
- Takes instrument profiles (pixel size, wavelength, file naming) and a separate brand profile (title, logo, colours). Profiles hold data and run no code.
- Built around PyOPIA pipeline choice: holography and SilCam so far, UVP next.

PyOPIA's sample holograms are not bundled. Download `holo_test_data_01.zip` from the
[PyOPIA sample-data release](https://github.com/SINTEF/pyopia/releases/tag/sample-data_v2.0.0) and open it in the page.

More in [docs/usage.md](docs/usage.md).

## Licence

Copyright 2026 Nimmo Smith Technologies Limited. GNU Affero General Public License, version 3 or later
(`AGPL-3.0-or-later`); see [LICENSE](LICENSE). If you modify this software and let others use it over a network, section 13
requires you to offer them your source. Every page links to this repository. Third-party licences are in
[THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).

PyOPIA is by SINTEF Ocean and contributors (BSD-3-Clause). This project is not endorsed by SINTEF, and neither is pyopia-nst.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) (commits are signed off under the DCO), the [Code of Conduct](CODE_OF_CONDUCT.md) and
[SECURITY.md](SECURITY.md).
