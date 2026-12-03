# Third-party licences

The site runs these components in the browser. Each is served with its own licence files; this page lists what a build includes.
Regenerate the package table for a build with `tools/third_party_licenses.py`.

## PyOPIA (pyopia-nst 2.20.0.2)

The analysis engine is pyopia-nst 2.20.0.2, https://github.com/nimmo-smith-technologies/pyopia-nst, a build of PyOPIA by Nimmo Smith
Technologies Limited. It is based on PyOPIA 2.20.0 from https://github.com/SINTEF/pyopia and is licensed BSD-3-Clause. The changes from
upstream are kept on branches named `feature/<name>` in the pyopia-nst repository. The wheel is copied into the site unmodified, apart from leaving out its tests. Its
licence file and metadata agree.

```
Copyright 2018 SINTEF OCEAN

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

## Pyodide 314.0.7

https://github.com/pyodide/pyodide, Mozilla Public License 2.0 (`LICENSE` at tag 314.0.7). Pyodide includes CPython, under the
Python Software Foundation License. The Pyodide runtime files are served unmodified, so MPL source requirements are met by
pointing to the Pyodide repository at the tag above.

## Python packages from the Pyodide 314.0.7 release

Declared licences, read from each package's metadata. The full licence texts are inside each wheel (`*.dist-info`), which the
site serves unmodified.

| Package | Version | Declared licence | Licence files in wheel |
|---|---|---|---|
| annotated-types | 0.7.0 | MIT License | 1 |
| decorator | 5.2.1 | BSD License | 1 |
| h5py | 3.13.0 | BSD License | 1 |
| imageio | 2.37.3 | BSD-2-Clause | 1 |
| lazy-loader | 0.5 | BSD-3-Clause | 1 |
| networkx | 3.6.1 | BSD-3-Clause | 1 |
| numpy | 2.4.6 | BSD-3-Clause AND 0BSD AND MIT AND Zlib AND CC0-1.0 | 17 |
| packaging | 26.1 | Apache-2.0 OR BSD-2-Clause | 3 |
| pandas | 3.0.2 | BSD License | 1 |
| pillow | 12.2.0 | MIT-CMU | 1 |
| pkgconfig | 1.6.0 | MIT License | 1 |
| pydantic | 2.12.5 | MIT | 1 |
| pydantic-core | 2.41.5 | MIT | 1 |
| python-dateutil | 2.9.0.post0 | BSD License; Apache Software License | 1 |
| pytz | 2026.1.post1 | MIT License | 1 |
| pywavelets | 1.9.0 | MIT AND BSD-3-Clause | 3 |
| scikit-image | 0.26.0 | BSD License | 1 |
| scipy | 1.18.0 | BSD License | 1 |
| setuptools | 82.0.1 | MIT | 15 |
| six | 1.17.0 | MIT License | 1 |
| tqdm | 4.67.3 | MPL-2.0 AND MIT | 1 |
| typing-extensions | 4.15.0 | PSF-2.0 | 1 |
| typing-inspection | 0.4.2 | MIT | 1 |
| xarray | 2026.2.0 | Apache-2.0 | 1 |

## Packages from PyPI (pure Python)

| Package | Version | Declared licence |
|---|---|---|
| toml | 0.10.2 | MIT |
| h5netcdf | 1.8.2 | BSD-3-Clause (see the licence file in the wheel) |
| tifffile | 2026.10.15 | BSD-3-Clause |
