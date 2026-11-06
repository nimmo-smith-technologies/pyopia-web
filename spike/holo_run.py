# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
"""Spike: run stock PyOPIA's holography pipeline over files, one at a time, and record versions, timing and results.

Same code runs natively and inside Pyodide. Not part of the product."""
import os
import sys
import time

import numpy as np
import pandas as pd


def versions():
    import pyopia
    import scipy
    import skimage
    import xarray
    return {'python': sys.version.split()[0], 'pyopia': pyopia.__version__, 'numpy': np.__version__, 'scipy': scipy.__version__,
            'scikit-image': skimage.__version__, 'pandas': pd.__version__, 'xarray': xarray.__version__}


def run(files, outdir, config_path, step_z=None, max_z=None, window=1, mode='pass'):
    import toml
    import pyopia.pipeline
    s = toml.load(config_path)
    st = s['steps']
    if step_z is not None:
        st['initial']['stepZ'] = step_z
    if max_z is not None:
        st['initial']['maxZ'] = max_z
    st['correctbackground'].update(average_window=window, bgshift_function=mode)
    os.makedirs(outdir, exist_ok=True)
    st['output']['output_datafile'] = os.path.join(outdir, 'stats')
    s['general']['raw_files'] = ''
    pipe = pyopia.pipeline.Pipeline(s)
    rows = []
    for f in files:
        t = time.perf_counter()
        pipe.run(f)
        rows.append({'file': os.path.basename(f), 'seconds': round(time.perf_counter() - t, 3)})
    return {'versions': versions(), 'rows': rows, 'settings': s}
