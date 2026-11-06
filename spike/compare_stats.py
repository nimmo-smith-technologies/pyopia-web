# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
"""Compare two PyOPIA stats NetCDF files: particle count and per-column agreement after sorting by position."""
import sys
import numpy as np
import xarray as xr
a, b = (xr.open_dataset(p).to_dataframe().reset_index(drop=True) for p in sys.argv[1:3])
print('rows', len(a), len(b))
if len(a) == len(b):
    key = ['minr', 'minc', 'maxr', 'maxc']
    a = a.sort_values(key).reset_index(drop=True)
    b = b.sort_values(key).reset_index(drop=True)
    for c in a.columns:
        if c in b and a[c].dtype.kind in 'fiu':
            d = np.nanmax(np.abs(a[c].values.astype(float) - b[c].values.astype(float))) if len(a) else 0
            print(f'{c:28s} max abs diff {d:.6g}')
