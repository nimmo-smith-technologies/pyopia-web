# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
"""The page hands raw file bytes to Python. Check that the pixels PyOPIA gets are exactly the pixels in the file, and that a
saved run state reads back unchanged."""
import io
import pathlib
import sys

import numpy as np
import pandas as pd
import pytest
from PIL import Image

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / 'pysrc'))
import pyopia_web  # noqa: E402


def make_pixels(rows=30, cols=40, seed=3):
    return np.random.default_rng(seed).integers(0, 256, size=(rows, cols), dtype=np.uint8)


def as_pgm(pixels):
    return b'P5\n%d %d 255\n' % (pixels.shape[1], pixels.shape[0]) + pixels.tobytes()


def as_pillow(pixels, fmt):
    buf = io.BytesIO()
    Image.fromarray(pixels).save(buf, fmt)
    return buf.getvalue()


ENCODERS = {
    '.pgm': as_pgm,
    '.png': lambda p: as_pillow(p, 'PNG'),
    '.tif': lambda p: as_pillow(p, 'TIFF'),
}


@pytest.mark.parametrize('ext', sorted(ENCODERS))
def test_pixels_are_exact(ext):
    pixels = make_pixels()
    image = pyopia_web.read_image(ENCODERS[ext](pixels), 'image' + ext)
    assert image.dtype == np.float64
    assert image.shape == pixels.shape
    assert np.array_equal(image, pixels.astype(np.float64) / 255)
    assert round(float(image.sum()) * 255) == int(pixels.sum(dtype=np.int64))


def test_background_decodes_the_same_way(tmp_path):
    settings = {'optics': {'pixel_um': 4.4, 'wavelength_nm': 658, 'n': 1.33, 'offset_mm': 27},
                'depth': {'min_z': 0, 'max_z': 10, 'step_z': 5},
                'recon': {'stack_clean': 0.02, 'filter_option': 2},
                'focus': {'summary': 'max_map', 'threshold': 0.97, 'function': 'find_focus_imax', 'merge_radius': 2,
                          'increase_dof': False},
                'segment': {'threshold': 0.97, 'min_area': 12},
                'background': {'mode': 'all', 'window': 1, 'divide': False},
                'output': {'focused_images': False, 'autosave_every': 0}}
    a = pyopia_web.Analysis(settings, str(tmp_path / 'work'))
    first, second = make_pixels(seed=1), make_pixels(seed=2)
    a.bg_add(as_pgm(first), 'D20260101T000000.000000.pgm')
    a.bg_add(as_pgm(second), 'D20260101T000001.000000.pgm')
    a.bg_done()
    expected = (first.astype(np.float64) / 255 + second.astype(np.float64) / 255) / 2
    assert np.array_equal(a.pipe.data['imbg'], expected)
    assert a.shape == first.shape


def as_pgm16(pixels16):
    return b'P5\n%d %d 65535\n' % (pixels16.shape[1], pixels16.shape[0]) + pixels16.astype('>u2').tobytes()


def only_grey8_error(data, ext):
    with pytest.raises(ValueError, match='only 8-bit grey'):
        pyopia_web.check_grey8(data)


def test_sixteen_bit_images_are_refused():
    pixels16 = np.random.default_rng(4).integers(0, 65536, size=(20, 30), dtype=np.uint16)
    only_grey8_error(as_pgm16(pixels16), '.pgm')
    only_grey8_error(as_pillow(pixels16, 'PNG'), '.png')


def test_colour_images_are_refused():
    colour = np.random.default_rng(5).integers(0, 256, size=(20, 30, 3), dtype=np.uint8)
    only_grey8_error(as_pillow(colour, 'PNG'), '.png')


def test_eight_bit_grey_images_are_accepted():
    for ext, encode in ENCODERS.items():
        pyopia_web.check_grey8(encode(make_pixels()))


def test_saved_state_reads_back_unchanged(tmp_path):
    settings = {'optics': {'pixel_um': 4.4, 'wavelength_nm': 658, 'n': 1.33, 'offset_mm': 27},
                'depth': {'min_z': 0, 'max_z': 10, 'step_z': 5}, 'recon': {'stack_clean': 0.02, 'filter_option': 2},
                'focus': {'summary': 'max_map', 'threshold': 0.97, 'function': 'find_focus_imax', 'merge_radius': 2, 'increase_dof': False},
                'segment': {'threshold': 0.97, 'min_area': 12}, 'background': {'mode': 'pass', 'window': 1, 'divide': False},
                'output': {'focused_images': False, 'autosave_every': 0}}
    first = pyopia_web.Analysis(settings, str(tmp_path / 'a'))
    first.parts = [pd.DataFrame({column: [1.5, np.nan, 3.25] for column in pyopia_web.PART_COLUMNS + ['_d_px']}).assign(
        file='D20260101T000001.000000.pgm', timestamp=pd.Timestamp('2026-01-01 00:00:01'))]
    second = pyopia_web.Analysis(settings, str(tmp_path / 'b'))
    second.restore(first.zip_bytes({}), first.state_bytes(), [], 0)
    pd.testing.assert_frame_equal(second.part_all(), first.part_all(), check_dtype=False)      # the datetime unit differs between pandas 2 and 3


def test_an_image_that_declares_more_pixels_than_the_page_reads_is_refused():
    out = io.BytesIO()
    Image.new('L', (5000, 4000)).save(out, 'PNG')              # 20 million pixels in a few kilobytes
    assert len(out.getvalue()) < 100_000
    with pytest.raises(ValueError, match='more than the 16 million'):
        pyopia_web.check_grey8(out.getvalue())
