# Spike results, 2026-11-05

Unmodified PyOPIA 2.19.0 (SINTEF/pyopia `fa80d99`) run over the first 3 files of PyOPIA's `holo_test_data_01` sample set
(35 PGM files, 1600 x 1200; zip sha256 `a9d034ad2ff7e3fd973a3769b39dd6a76bfb0fa6b6df48f817e32336df3e6a6c`), using PyOPIA's
`config-holo.toml` with `stepZ` varied. The first file builds the background, so two files give results.

| | native A | native B | Pyodide |
|---|---|---|---|
| Python | 3.12.3 | 3.14.6 | 3.14.2 |
| numpy | 2.5.4 | 2.4.6 | 2.4.6 |
| scipy | 1.18.1 | 1.18.0 | 1.18.0 |
| scikit-image | 0.24.0 | 0.26.0 | 0.26.0 |
| pandas | 2.3.3 | 3.0.2 | 3.0.2 |
| xarray | 2023.12.0 | 2026.2.0 | 2026.2.0 |

Native A uses PyOPIA's own pins. Native B uses Pyodide 314.0.7's versions. Pyodide ran under Node 22 on a 4-core, 16 GB Linux
machine, with toml, h5netcdf and cmocean added as pure-Python wheels.

## Results

- PyOPIA runs unmodified in Pyodide, though its pins (`scikit-image<0.25`, `xarray<2024`, `pandas<3`, Python 3.12) differ.
- Particle counts and all columns matched between native and Pyodide at `stepZ` 2.0 (1118 particles), 2.5 (1199) and 1.0 (1099).
  Largest difference 2.8e-14.
- Pyodide took about 1.9 to 2.1 times the native run time.
- scikit-image 0.26 deprecates `remove_small_objects(min_size=)` (the new threshold removes objects smaller than or equal to its
  value) and three `RegionProperties` names. Counts did not change here. PyOPIA needs updating for these.
- Wasm heap at the end of a 3-file run:

| planes | stepZ | heap | result |
|---|---|---|---|
| 11 | 5.0 | 949 MB | ran |
| 21 | 2.5 | 1535 MB | ran |
| 41 | 1.25 | 2707 MB | ran |
| 51 | 1.0 | 3293 MB | ran |
| 101 | 0.5 | | failed: kernel array (1600 x 1200 x 101, complex128, about 3.1 GB) too big |

About 58 MB per plane plus 300 MB. Native A at 101 planes peaked at 5044 MB.

## Next

Browser, phone and iPad runs; the other pipelines; the speed-up variant.

## Reproduce

`holo_run.py` (pipeline loop), `native_ref.py`, `pyodide_run.mjs`, `compare_stats.py`; raw output in `results/`.
