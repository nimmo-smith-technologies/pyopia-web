# pyopia-web

<img src="site/logo.svg" alt="pyopia-web logo" width="96" align="right">

[PyOPIA](https://github.com/SINTEF/pyopia) in your browser. No server, no Docker, no install. The analysis runs on your own
device in [Pyodide](https://pyodide.org) (Python compiled to WebAssembly), and your images stay on it.

The analysis engine is [pyopia-nst](https://github.com/nimmo-smith-technologies/pyopia-nst), a build of PyOPIA based on
[SINTEF's PyOPIA](https://github.com/SINTEF/pyopia) 2.20.0. The page shows the exact version and wheel hash it runs.

A light companion to [pyopia-gui](https://github.com/nimmo-smith-technologies/pyopia-gui), which runs PyOPIA through Docker and
suits large jobs. Use pyopia-web for quick looks, checking settings and teaching, on laptops and desktops and, for small hologram jobs, on tablets and phones. SilCam runs need about 1.4 to 1.6 GB of memory and have not been tried on a tablet or phone.

Live site: https://nimmosmith.co.uk/pyopia-web/

## Status

The first release is [v0.1.0](https://github.com/nimmo-smith-technologies/pyopia-web/releases/tag/v0.1.0): a zip of the site with a checksum file, which you can serve yourself (see [docs/usage.md](docs/usage.md)). The page runs pyopia-nst 2.20.0.6 in Pyodide 314.0.7. Its browser tests compare the results with native
Python running the same wheel and library versions, on PyOPIA's sample holograms and example SilCam images: the tables, the size distribution
and the focused images are identical. Reconstruction runs in single precision unless you choose double. Memory and speed were measured in
desktop Chromium; the phone and tablet results are from an earlier engine, PyOPIA 2.19.0. A workflow builds a release zip from a version tag.

## What it does

- Loads the analysis engine once; the browser caches it.
- Sets PyOPIA's holography or SilCam parameters from a form.
- Processes PGM, PNG and TIFF holograms, or SilCam images (`.silc`, `.bsilc`, `.bmp`), or zips of them, with progress and resume.
- Optionally classifies SilCam particles with a PyOPIA classifier model, without TensorFlow.
- Saves a zip with the particle table, size distribution, PyOPIA NetCDF statistics, particle images, settings and software versions, under a name you choose, in a save dialog where the browser has one.
- Shows the size distribution on log-log axes and makes montages of the particles.
- Takes instrument profiles (pixel size, wavelength, file naming) and a separate brand profile (title, logo, colours). Profiles hold data and run no code.
- Built around PyOPIA pipeline choice: holography and SilCam so far, UVP next.

PyOPIA's sample data are not bundled. The Example data card at the top of the page links to the sample holograms
(`holo_test_data_01.zip`, from the [PyOPIA sample-data release](https://github.com/SINTEF/pyopia/releases/tag/sample-data_v2.0.0)), to PyOPIA's
ten example SilCam images and to its default classifier. Download what you want and choose it in the page.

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
