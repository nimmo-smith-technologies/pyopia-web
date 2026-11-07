# Using pyopia-web

## Steps

1. **Load the engine.** The first visit downloads Python and the libraries; later visits use the browser cache. The page shows
   the Python, Pyodide, PyOPIA and library versions.
2. **Settings.** Use the form or load a PyOPIA `config.toml`. Depth planes = `(maxZ - minZ) / stepZ + 1`. The default step is 5 mm (11 planes over 50 mm), which keeps memory low; a smaller step gives finer depth resolution and needs more. The page estimates
   memory from image size and planes before you start.

   **About the data (optional).** Title, project, instrument, station, creator, creator email and web address, institution and a licence for the
   results are written into the results file as its descriptive attributes. A blank one is recorded as `NOT_SPECIFIED`. PyOPIA itself
   writes `CC BY-SA 4.0` as the licence when none is given. This page does not: the file states a licence only if you enter one.
3. **Files.** Pick 8-bit grey PGM, PNG or TIFF files, or a zip. A zip is read in pieces, never loaded whole, and is refused above
   65,534 entries, 256 MB for one image or 32 GB in all. For PyOPIA's sample data, download
   [`holo_test_data_01.zip`](https://github.com/SINTEF/pyopia/releases/tag/sample-data_v2.0.0) and choose it here. Files run in
   name order and keep their own names.

   PyOPIA reads each recording time from the image itself where it is embedded (as in PyOPIA's sample holograms), else from a
   `D<yyyymmddThhmmss>` file name. A time found by an instrument profile's name pattern is passed to PyOPIA in that form. A file that
   cannot be analysed, because it is not an 8-bit grey image or has no recording time, is skipped, and the run carries on with the
   next file. Nothing is analysed with an invented time. To include a skipped file, rename it to include its time (for example
   `D20260105T120000.pgm`) or use an instrument profile that describes your file names.
4. **Process.** Choose the first and last file and a background method: static (the first N usable files), moving average, or all files. Skipped files do not count towards N.
   Progress is saved in the browser every few files, so a closed tab can resume.
5. **Results.** View and save one zip: particle table, size distribution, PyOPIA NetCDF statistics (opens with `xarray`), focused
   images, the settings and a versions summary. `processing.json` records the pipeline as PyOPIA ran it and, for each page load that
   worked on the run (two after a resume), the time, page version, browser, Python and Pyodide versions and every installed package with
   its version. Every row of the particle table names the file as you named it and carries the
   recording time PyOPIA found. `files.csv` lists every file in order with its status (background, analysed or skipped), the reason
   for any skip, its particle count and the seconds it took, so each result can be traced to its input and each skipped file is accounted for.
   The size distribution shows as bars or on log-log axes (points joined across neighbouring classes; a class with no particles is left out, since a log axis
   cannot show zero). The page remembers which you chose. On log-log axes a second choice sets the size axis: whole decades around the data, or the full range of PyOPIA's size classes
   (the same for every run, so plots can be compared). **Save plot (SVG)** saves the plot shown, on a white background.

## Profiles

Profiles are small JSON files that hold data only. They never run code. There are two separate kinds, listed in
`profiles/index.json`:

```json
{ "instruments": ["sample.json"], "brand": null }
```

**Instrument profile.** Defaults for one data source, shown as one button each in Settings. It can also say how the recording
time is written in file names. The profile name is saved with each result, with a flag if the values were changed afterwards.

```json
{
  "kind": "instrument",
  "id": "example",
  "label": "Example instrument",
  "note": "Shown under the buttons.",
  "settings": { "optics.pixel_um": 3, "optics.wavelength_nm": 650, "depth.step_z": 0.25 },
  "filenames": [
    { "pattern": "^frame_(?<date>\\d{8})T(?<time>\\d{6})_(?<ms>\\d{3})ms\\.tiff?$", "time": "date+time+ms" }
  ]
}
```

Setting names are the page's own (for example `optics.pixel_um`). Unknown names are ignored and listed, and a value outside the
allowed range rejects the whole profile with a message. Patterns need the named groups `date` (yyyymmdd) and `time` (hhmmss),
plus `ms` for `date+time+ms`, and are tried before PyOPIA's own `D<yyyymmdd>T<hhmmss>` pattern. A profile in the page's
folder can also be loaded with `?profile=profiles/name.json`.

**Brand profile.** A title, a logo and colours, for a copy of the page built into another product. It is separate from instrument
profiles.

```json
{
  "kind": "brand",
  "title": "Example Analysis",
  "logo": "logo.svg",
  "colors": { "heading": "#0b5cad", "accent": "#0b5cad" },
  "dark_colors": { "bg": "#101010" }
}
```

The logo is an svg, png, jpg or webp file in the same folder as the page. Colours are six-digit hex values for `bg`, `card`,
`text`, `muted`, `line`, `heading`, `accent`, `accent-text` and `bad`. Anything else is rejected. The link to the source code
at the top of the page and in the footer stays in every branded copy.

A profile that cannot be read or does not pass the checks is reported on the page and the rest of the page works as normal.

## Memory and speed

Measured with unmodified PyOPIA 2.19.0 in Pyodide 314.0.7 (Python 3.14.2, numpy 2.4.6, scipy 1.18.0, scikit-image 0.26.0,
pandas 3.0.2, xarray 2026.2.0) on 1600 x 1200 holograms:

| depth planes | memory | result |
|---|---|---|
| 11 | 0.9 GB | ran |
| 21 | 1.5 GB | ran |
| 41 | 2.7 GB | ran |
| 51 | 3.3 GB | ran |
| 101 | | failed: array too big |

That is about 58 MB per plane plus 340 MB at this image size, so PyOPIA's 101-plane example settings need a larger `stepZ` here
or pyopia-gui. Pyodide took about twice the native time. A faster PyOPIA reconstruction is planned upstream and should lower
both figures.

Measured on an iPhone 18 Pro (iOS 27.0.1, Safari 27) with the same engine: the memory test with 11 planes of 1600 x 1200 completed (engine
memory 971 MB, the same sums and particle count as Chromium) and with 21 planes the page did not finish. A real run with a 4 mm step (14 planes, moving-average background) completed and matched native Python; a 3 mm step (18 planes) crashed the tab. On an iPad Air (4th generation, iOS 26.7.2, Safari 26) 11 and 21 planes completed
(971 and 1585 MB, with the same sums, particle counts and engine memory as Chromium) and 41 planes did not finish. The same iPad completed a real run with a 3 mm step (18 planes, moving-average background) that matched native Python byte for byte in the tables and focused images. Memory varies, so the
page remembers, in each browser, the most memory a test or run has completed with and the smallest at which one ran out, and warns
when the settings would need more. Clear results forgets them. Before a browser has run out, it warns above about 1,250 MB.

Results matched native Python exactly on the sample data at three depth steps (particle counts 1118, 1199, 1099).

## Build and self-host

`python tools/build.py` writes the whole site to `dist/`: the page, and the engine (Pyodide, its packages and PyOPIA) in
`dist/pyodide/`, about 54 MB. It needs Python 3.12 or later and internet access, and checks every download against the SHA-256
recorded in `tools/bundle.json`. Nothing it makes is committed.

Serve `dist/` with any static web server, for example `python -m http.server -d dist`, at any path on the server. All addresses are
relative and the page loads nothing from other origins, so a copy works on a network with no internet access. The page's scripts
carry the build version in their addresses, so a new build is not hidden by a browser's cached copy. The page shows the version and
the engine's versions in its footer. GitHub Pages cannot send headers, so the page sets its Content-Security-Policy in a `<meta>`
tag; a server that can send headers should send the same policy as a header.

## Reproducing the spike

`spike/native_ref.py STEPZ N OUTDIR DATADIR` runs natively, `spike/pyodide_run.mjs` runs the same code in Pyodide under Node,
and `spike/compare_stats.py A.nc B.nc` compares the statistics files. Raw results are in `spike/results/`.

## Help

Open an issue with the version block from the page, your settings file, browser and device.
