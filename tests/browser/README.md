# Browser tests

These run the built site in Chromium and compare what a user gets with a native Python run of the same PyOPIA and library
versions. They need Python 3.14, Node 22, about 1 GB of disk and a few minutes.

```
python -m pip install -r requirements-golden.txt && python -m pip install --no-deps --ignore-requires-python "$(python tools/engine_requirement.py)"
python tools/build.py                           # writes dist/
python tools/prepare_test_data.py testdata      # sample holograms, test inputs and the native (golden) results
npm install && npx playwright install chromium
npm run test:browser
```

`SITE_ROOT` (default `dist`) and `TESTDATA` (default `testdata`) choose the built site and the prepared data. Neither is committed.
`fixtures/` holds a test instrument profile, which the test server adds to the built site.

| File | What it checks |
|---|---|
| `engine.test.mjs` | the panels are inert until the engine loads; it loads from the page's own origin; no scroll at phone width |
| `run.test.mjs` | 12 sample holograms against the native results; a background from all files; PGM, TIFF and PNG inputs; a zip with junk entries and reversed order; a file with no recording time skipped midway; an instrument profile's settings and file name pattern |
| `resume.test.mjs` | resume after a page reload, and in place after Stop, give exactly the uninterrupted results |
| `kinds.test.mjs` | `"kinds"` in `profiles/index.json`: a page locked to one kind of images, and what happens with two, an empty list or an unknown kind (no engine needed) |
| `identity.test.mjs` | the header (logo at the left, title and subtitle beside it, source link at the right, no sideways scroll at phone width); the favicon, home-screen icons and manifest |
| `save.test.mjs` | the montage's Particles and Relative scale boxes by layout; the Save buttons' dialog, suggested names and the output file name; choosing a folder |
| `memory.test.mjs` | the memory warning with and without history; what a browser remembers of a memory test, a restart and Clear results |
| `limits.test.mjs` | a zip over 250 MB is read in pieces with low page memory; the memory test at 11, 21 and 41 planes |
