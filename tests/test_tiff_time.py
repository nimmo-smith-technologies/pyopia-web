# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
"""A TIFF hologram can carry its recording time in its ImageDescription (pyopia-nst 2.20.0.7 and later). The page's load step takes
it from there whatever the file is called, and still refuses a file named in no D<yyyymmddThhmmss> form that has no embedded time."""
import io
import pathlib
import sys

import numpy as np
import pandas as pd
import pytest
import tifffile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / 'pysrc'))
import pyopia_web  # noqa: E402

PIXELS = np.random.default_rng(1).integers(0, 256, size=(64, 80), dtype=np.uint8)
EMBEDDED = 'seq=0;unix_ts=1796649384.970600;rate_hz=1'


def tiff_bytes(description):
    buf = io.BytesIO()
    tifffile.imwrite(buf, PIXELS, description=description)
    return buf.getvalue()


@pytest.mark.parametrize('name', ['frame_20261207T131624_970ms_000123.tiff', 'plain.tif'])
def test_the_time_comes_from_the_image_description_whatever_the_name(name):
    data = tiff_bytes(EMBEDDED)
    assert pyopia_web.problem_with(data, name) is None
    path = pathlib.Path(__file__).parent / '_tiff_time_tmp' / name
    path.parent.mkdir(exist_ok=True)
    try:
        path.write_bytes(data)
        assert pyopia_web.file_time(str(path)) == pd.Timestamp('2026-12-07 13:16:24.970600')
    finally:
        path.unlink(missing_ok=True)
        path.parent.rmdir()


@pytest.mark.parametrize('description', [None, 'seq=0;rate_hz=1'])
def test_a_tiff_with_no_embedded_time_and_no_d_name_is_refused(description):
    assert pyopia_web.problem_with(tiff_bytes(description), 'frame_20261207T131624_970ms_000123.tiff') == 'no recording time found.'
