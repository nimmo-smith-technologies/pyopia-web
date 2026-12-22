# Using pyopia-web

The page runs pyopia-nst 2.20.0.7, a build of PyOPIA based on 2.20.0. Results made with it can differ from results made with older PyOPIA
releases, such as 2.19.0, which had known problems that later releases fixed. In particular, from pyopia-nst 2.20.0.4 the Sobel focus function (the default for holograms) returns the intensity of the focused particle, not the image of its edges, so hologram sizes and counts differ from those made with 2.20.0.3 or earlier: on the 12 sample holograms the same run found 47 particles with 2.20.0.5, 2.20.0.6 and 2.20.0.7 and 23 with 2.20.0.3. SilCam results are not affected. Saved results record the distribution, version and wheel hash.

## Steps

1. **Load the engine.** The first visit downloads Python and the libraries; later visits use the browser cache. The page shows
   the Python, Pyodide, PyOPIA and library versions.
2. **Settings.** Use the form. Depth planes = `(maxZ - minZ) / stepZ + 1`. The default step is 5 mm (11 planes over 50 mm), which keeps memory low; a smaller step gives finer depth resolution and needs more. The page estimates
   memory from image size and planes before you start.

   **About the data (optional).** Title, project, instrument, station, creator, creator email and web address, institution and a licence for the
   results are written into the results file as its descriptive attributes. A blank one is recorded as `NOT_SPECIFIED`. PyOPIA itself
   writes `CC BY-SA 4.0` as the licence when none is given. This page does not: the file states a licence only if you enter one.
   **Output file name** is not written into the results file. It is the start of the name suggested when you save: the range of files is added,
   so `survey` gives `survey-1-12.zip`, `survey-1-12-particles.csv` and so on, and a blank box gives `pyopia-web`. Characters a file name cannot
   hold are left out. Each Save button (the results zip, the CSV files, the plot, the montage and a saved run) opens the browser's save dialog with
   that name where the browser has one, which is the case in Chromium-based desktop browsers such as Chrome and Edge. Other browsers, such as
   Firefox and Safari, have no such dialog for a page, so the file downloads under that name to wherever the browser keeps downloads.
3. **Files.** Pick 8-bit grey PGM, PNG or TIFF files (holograms; SilCam images are described below), or a zip, or press Choose a folder to take the images directly in a folder (files in its subfolders are left out, and the page says how many). A zip is read in pieces, never loaded whole, and is refused above
   65,534 entries, 256 MB for one image or 32 GB in all. For PyOPIA's sample data, open the Example data card at the top of the page, which links to the sample holograms
   ([`holo_test_data_01.zip`](https://github.com/SINTEF/pyopia/releases/tag/sample-data_v2.0.0)), the SilCam example images and the default classifier, and choose the file here. Files run in
   name order and keep their own names.

   PyOPIA reads each recording time from the image itself where it is embedded (as in PyOPIA's sample holograms, or, for a TIFF, in its ImageDescription as `unix_ts=<seconds since 1970, UTC>`, from pyopia-nst 2.20.0.7), else from a
   `D<yyyymmddThhmmss>` file name. A time found by an instrument profile's name pattern is passed to PyOPIA in that form. A file that
   cannot be analysed, because it is a hologram that is not an 8-bit grey image or has no recording time, is skipped, and the run carries on with the
   next file. Nothing is analysed with an invented time. To include a skipped file, rename it to include its time (for example
   `D20260105T120000.pgm`) or use an instrument profile that describes your file names.
4. **Process.** Choose the first and last file and a background method: static (the first N usable files), moving average, centred moving average, or all files. Skipped files do not count towards N. With the centred method no file is spent building the background: each file's background is the mean of the N files nearest to it in the list, alternating before and after it (only the side that exists at the start and end), the file itself is not in its own background, and every file is analysed. It needs at least two files. The page hands each file's neighbours to PyOPIA's own centred step (`pyopia.background.CorrectBackgroundCentred`, new in pyopia-nst 2.20.0.3) as it goes, which keeps the 8-bit frames it has read, so each file is read once (from pyopia-nst 2.20.0.5 on; before that PyOPIA's pipeline made the step afresh for every image and each image read its neighbours again).
   Progress is saved in the browser every few files, so a closed tab can resume.
5. **Results.** View and save one zip: particle table, size distribution, PyOPIA NetCDF statistics (opens with `xarray`), focused
   images, the particle images PyOPIA kept (`rois/`, one file per recording time), the settings and a versions summary. `processing.json` records the pipeline as PyOPIA ran it and, for each page load that
   worked on the run (two after a resume), the time, page version, browser, Python and Pyodide versions and every installed package with
   its version. Every row of the particle table names the file as you named it and carries the
   recording time PyOPIA found. `files.csv` lists every file in order with its status (background, analysed or skipped), the reason
   for any skip, its particle count and the seconds it took, so each result can be traced to its input and each skipped file is accounted for.
   The size distribution is drawn on log-log axes (points joined across neighbouring classes; a class with no particles is left out, since a log axis
   cannot show zero). The size axis runs over whole decades around the data or over the full range of PyOPIA's size classes (the same for every
   run, so plots can be compared). **Save plot (SVG)** saves the plot, on a white background. The focused image of any file is in a panel that
   starts closed, with an option to enhance its contrast.

   **Montage.** Make montage packs the particle images onto one canvas with PyOPIA's own montage code. A square layout spreads about N
   particles (the Particles box) over the canvas. A circular layout tries every particle, largest first, inside a circle whose area is the
   relative scale (1 is the whole canvas) of the canvas: set it in proportion to the amount of data when comparing montages. Canvas size and
   contrast enhancement are set beside the button. Enhancement is on by default, because focused holographic particles are pale. A scale bar
   shows the camera's own pixel size. Placement is random but fixed, so the same results give the same montage. Save montage (PNG) saves it.
   After a reload, Show on the saved run offers the same montage and focused images once PyOPIA is loaded. The saved zip also works with
   PyOPIA's own command: unpack it and run `pyopia make-montage stats-STATS.nc` in that folder (checked with pyopia-nst 2.20.0.2).


## SilCam images

Choose SilCam files under Files (the page recognises them, and "Images from" in the Instrument section of Files can override that). The page then takes `.silc`, `.bsilc` and
`.bmp` files, or zips of them, and shows the settings that apply to them: pixel size, the path length of the sample volume, the
segmentation threshold, and the background. The settings and the steps are PyOPIA's own for these images (`pyopia.instrument.silcam.generate_config`),
and a run gave the same particles as PyOPIA's own pipeline at the same library versions (101 particles in five images of PyOPIA's example set).

- **File names.** The recording time comes from the name, as `D<yyyymmddThhmmss.ffffff>.silc`. A file with any other name is skipped, with the reason.
- **Checks before reading.** A `.silc` or `.bsilc` file is a NumPy array. Its header is read first: the array must be 8-bit, of the shape the
  suffix needs, between 16 x 16 and 16 million pixels, and exactly as long as the header says. Nothing in the file is run. A file that fails is
  skipped, with the reason, and the run carries on. Bitmaps must be 8-bit colour.
- **Background.** The default is PyOPIA's moving average of 5 files, with the image divided by it. The first 5 files build it and give no results.
  The same settings as for holograms are offered: other window sizes, a static background from the first files, or from all of them.
  The result depends strongly on the background: with the example images, a background of 1 file gave 894 particles in the 9 images analysed and a background of 5 files gave 101 in 5.
- **Memory.** Each image is held as three float64 planes (122 MB at 2464 x 2056 pixels). Since pyopia-nst 2.20.0.3 the background keeps its frames as 8-bit
  integers (15 MB each) and sums them exactly, so it needs far less than before. Measured in Chromium on the page's own SilCam test of 2464 x 2056 images,
  each in a fresh page (the same with 2.20.0.3 and 2.20.0.5), the engine's heap peaked at 1,257 MB with a moving average of 1 to 5 files (the heap grows in steps, so the smaller ones may need less),
  1,379 MB with 8 files and 1,378 MB with 10. Real runs of PyOPIA's ten example images on the live page (2.20.0.6, each in a fresh page) peaked higher, at 1,429, 1,429, 1,566, 1,444 and 1,581 MB with 1, 2, 3, 5 and 8 files, so the page's estimate adds 310 MB to the test's fit. With pyopia-nst 2.20.0.2 the same test peaked at 1,576, 1,794, 2,159 and 2,645 MB with 1, 2, 3 and 5 files.
  A background from all the files was 1,308 MB with 2.20.0.2 and was not measured again, and runs with the classifier and with the centred background were not measured (the page uses the same estimate for the centred background). The page estimates 766 MB + 122 MB x (6.6 + 0.33 per file beyond 5), assuming images of the example size,
  and warns as it does for holograms. SilCam runs have not been measured on a phone or tablet, and at about 1.4 to 1.6 GB they may not fit on one.
- **Classification.** Optionally choose a PyOPIA classifier model (a `.keras` file) under Settings. The page does not use Keras. It reads the
  file's configuration and weights as data, refuses a model with any layer or setting it does not compute, and runs the network with NumPy.
  It reproduced PyOPIA's own classifier (TensorFlow 2.21.0, Keras 3.15.1) to within 2e-6 in probability, and gave the same class for every one of 162 test
  images and 101 particles. The particle table gains `predicted_class` and a `probability_` column for each class, and the results list the class counts.
  The model's SHA-256 is recorded in `processing.json` and in the results file. It took about 0.2 s a particle in the browser (36 s against 14 s for 101 particles).
  The model is saved with an interrupted run, so a resume needs no second choice.
- **Results.** As for holograms, without depth or focused images. The montage is in colour. The size distribution and everything else are the same.
- **Sample data.** PyOPIA's ten example images are in `pyopia-example-images-10.zip`, and its default classifier is
  `pyopia-default-classifier-20250409.keras`, both on PyOPIA's sample-data host (`pysilcam.blob.core.windows.net/test-data/`). I found no licence statement for them.

A result depends on the library versions. Run natively at PyOPIA's own pinned scikit-image (0.24.0, with numpy 2.5.4 and pandas 2.3.3), the same ten images
gave 103 particles, two more than at the page's versions (scikit-image 0.26.0, numpy 2.4.6, pandas 3.0.2). I have not isolated which version causes it.
`processing.json` in each results zip records the versions.

## Profiles

Profiles are small JSON files that hold data only. They never run code. There are two separate kinds, listed in
`profiles/index.json`:

```json
{ "instruments": ["sample.json"], "brand": null }
```

An optional `"kinds"` list in the same file says which images the page offers: `"holo"` for holograms, `"silcam"` for SilCam images.
With one kind, for example `{ "instruments": ["sample.json"], "kinds": ["holo"], "brand": null }`, the page is locked to it. The
"Images from" choice, and the settings and file types of the other kind, are not shown. A profile or a saved copy of the settings for
the other kind is refused with a message. With two kinds, an empty list or only unknown names, the choice stays as it is, and the
last two are reported on the page. Without `"kinds"` nothing changes.

An optional `"hide"` list in the same file leaves blocks of the page out. The one block it knows is `"exampledata"`, the Example data card
in the header, which links to PyOPIA's sample files. For example `{ "instruments": ["sample.json"], "hide": ["exampledata"], "brand": null }`.
An unknown name is ignored and reported on the page, as for `"kinds"`. Without `"hide"` nothing changes.

**Instrument profile.** Defaults for one data source, offered through one "Use example settings" button in Settings, which applies the profile for the kind of images chosen (a profile named in the address takes precedence). It can also say how the recording
time is written in file names. The optional `"button"` (up to 40 characters) replaces the button's wording, "Use example settings". The profile name is saved with each result, with a flag if the values were changed afterwards.

```json
{
  "kind": "instrument",
  "id": "example",
  "label": "Example instrument",
  "note": "Shown under the buttons.",
  "button": "Use the example's settings",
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

Reconstruction runs in single precision (float32) unless Settings, Reconstruction, Precision says double (float64, which is what the
engine does when it is not told otherwise). Single precision takes about half the memory and is faster. It can give slightly different
numbers: on the 12 sample holograms below (7 analysed) the particle tables from the two precisions were identical with 2.20.0.2 (23 particles; not repeated with 2.20.0.6), and an earlier
check of 35 holograms with a pre-release build of the same code found one particle fewer in 19,924 in single precision, and that was not repeated
with pyopia-nst. Use double precision to match results made with PyOPIA's own defaults.
The engine's `workers` option is not offered: Pyodide has no usable threads, so reconstruction runs on one.

Measured in headless Chromium 153 on Linux with pyopia-nst 2.20.0.2 (not measured again with 2.20.0.6) in Pyodide 314.0.7 (Python 3.14.2, numpy 2.4.6, scipy 1.18.0,
scikit-image 0.26.0, pandas 3.0.2, xarray 2026.2.0), on a synthetic 1600 x 1200 hologram. The last column is the same reconstruction and
focus run natively in double precision with the same wheel (Python 3.14.10, numpy 2.4.6). Each figure is one run.

| depth planes | single: engine memory | single: time in page | double: engine memory | double: time in page | double: time natively |
|---|---|---|---|---|---|
| 11 | 0.4 GB | 1.2 s | 0.6 GB | 1.5 s | 0.6 s |
| 21 | 0.5 GB | 1.4 s | 0.7 GB | 1.9 s | 0.9 s |
| 41 | 0.7 GB | 2.5 s | 1.0 GB | 3.6 s | 1.8 s |
| 51 | 0.7 GB | 3.1 s | 1.1 GB | 4.4 s | 2.2 s |
| 101 | 1.1 GB | 6.1 s | 1.9 GB | 8.8 s | 4.5 s |

That is about 8 MB per plane plus 370 MB in single precision and about 15 MB per plane plus 440 MB in double precision at this image size,
so PyOPIA's 101-plane example settings run here in single precision when the device has about 1.5 GB to spare once the background is counted. In double precision the page took
between 1.9 and 2.5 times the native time. The particle counts (278, 236, 288, 327 and 559) were the same in both precisions and matched native Python
at every size. A whole run needs more than the reconstruction alone. Measured over 12 sample holograms with moving-average backgrounds of 1 to 10 files, a run peaked at about
400 MB + 9.3 MB per plane + 23 MB per background file in single precision, and 440 MB + 16.6 MB per plane + 23 MB per background file in double precision.
That is 4.9 or 8.6 bytes per pixel per plane and 12 bytes per pixel for each background file, not the 8 bytes of one image that the 2.19.0 estimate
assumed. The page's estimate uses these fits (16 runs, one each), and is above every reading but two, which it is within 5 MB of. The readings departed
from the fits by up to 34 MB, so treat the estimate as good to about that much.

The next paragraph was measured with PyOPIA 2.19.0 and has not been repeated with pyopia-nst.

Measured on an iPhone 18 Pro (iOS 27.0.1, Safari 27) with PyOPIA 2.19.0: the memory test with 11 planes of 1600 x 1200 completed (engine
memory 971 MB, the same sums and particle count as Chromium) and with 21 planes the page did not finish. A real run with a 4 mm step (14 planes, moving-average background) completed and matched native Python; a 3 mm step (18 planes) crashed the tab. On an iPad Air (4th generation, iOS 26.7.2, Safari 26) 11 and 21 planes completed
(971 and 1585 MB, with the same sums, particle counts and engine memory as Chromium) and 41 planes did not finish. The same iPad completed a real run with a 3 mm step (18 planes, moving-average background) that matched native Python byte for byte in the tables and focused images. Memory varies, so the
page remembers, in each browser, the most memory a test or run has completed with and the smallest at which one ran out, and warns
when the settings would need more. Clear results forgets them. Before a browser has run out, it warns above about 1,250 MB, or 2,000 MB in a desktop browser that reports 8 GB or more of memory.

The browser tests compare the page's results with native Python running the same wheel and library versions. On PyOPIA's sample holograms (12 files, 7 analysed, 47 particles) and on the SilCam example images, the particle table, the size distribution and the focused images are identical.

## Use in a frame

An application can show the page in a frame and give it settings and files. The page must be served at the same address (origin)
as the application, and the application adds `?embed=1` to the page's address. The page then leaves out its title bar, theme switch
and GitHub button, takes the colours the application gives and reports its height. The footer stays, with the licence and engine
notices. Without `?embed=1`, or when the page is not in a frame, nothing changes.

The application and the page exchange messages with `postMessage`. The page takes a message only from the window that holds the
frame, at its own origin, and sends only to that window.

| Message | Sent by | Content |
| --- | --- | --- |
| `pyopia-web:ready` | page | the page can take messages |
| `pyopia-web:height` | page | `{height}`, the page's height in pixels; sent again when it changes |
| `pyopia-web:theme` | application | `{scheme: "light" or "dark", colors: {…}}`; the colour names are `bg`, `card`, `text`, `muted`, `line`, `heading`, `accent`, `accent-hover`, `accent-text` and `bad`, each as `#rrggbb`; other names and values are ignored |
| `pyopia-web:settings` | application | `{settings: {"optics.pixel_um": 3, …}}`, using the setting names of the settings file (`settings.json` in the results zip); other names, and values of the wrong kind for the setting, are ignored; the kind of images is set first |
| `pyopia-web:files` | application | `{files: [File, …]}`, chosen as with Choose files; the page loads the engine first if needed, and gives the settings again once it has read the files, because choosing files of a kind resets that kind's defaults |

## Build and self-host

`python tools/build.py` writes the whole site to `dist/`: the page, and the engine (Pyodide, its packages and PyOPIA) in
`dist/pyodide/`, about 54 MB. It needs Python 3.12 or later and internet access, and checks every download against the SHA-256
recorded in `tools/bundle.json`. Nothing it makes is committed.

Serve `dist/` with any static web server, for example `python -m http.server -d dist`, at any path on the server. All addresses are
relative and the page loads nothing from other origins, so a copy works on a network with no internet access. The page's scripts
carry the build version in their addresses, so a new build is not hidden by a browser's cached copy. The page shows the version and
the engine's versions in its footer. GitHub Pages cannot send headers, so the page sets its Content-Security-Policy in a `<meta>`
tag; a server that can send headers should send the same policy as a header.

## Help

Open an issue with the version block from the page, your settings file, browser and device.
