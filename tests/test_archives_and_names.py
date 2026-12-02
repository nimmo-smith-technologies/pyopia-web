# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
"""Archives chosen by the user are untrusted, and so are the file names in them. Check the limits and the cleaning of names."""
import io
import pathlib
import sys
import zipfile

import numpy as np
import pandas as pd
import pytest
from PIL import Image

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / 'pysrc'))
import pyopia_web  # noqa: E402


def make_zip(entries, patch=None):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w') as z:
        for name, data in entries:
            z.writestr(name, data)
    data = buf.getvalue()
    return io.BytesIO(patch(data) if patch else data)


IMAGES = [('run/b.pgm', b'P5\n1 1 255\n\x00'), ('run/a.png', b'x'), ('run/c.tif', b'x')]


def test_only_image_members_are_listed():
    entries = IMAGES + [('run/notes.txt', b'x'), ('__MACOSX/run/._a.png', b'x'), ('run/._b.pgm', b'x'), ('run/', b''), ('run/d.TIFF', b'x')]
    _, members, total = pyopia_web.scan_zip(make_zip(entries))
    assert [m[1] for m in members] == ['b.pgm', 'a.png', 'c.tif', 'd.TIFF']
    assert members[0][0] == 'run/b.pgm' and total == sum(m[2] for m in members)


def test_a_file_that_is_not_a_zip_is_refused():
    with pytest.raises(ValueError, match='not a zip'):
        pyopia_web.scan_zip(io.BytesIO(b'this is not a zip file'))


def test_too_many_entries_are_refused_before_the_zip_is_opened(monkeypatch):
    monkeypatch.setattr(pyopia_web, 'MAX_ZIP_ENTRIES', 2)
    with pytest.raises(ValueError, match='more than 2 entries'):
        pyopia_web.scan_zip(make_zip(IMAGES))


def test_a_zip64_entry_count_is_refused():
    def to_zip64_marker(data):
        i = data.rfind(b'PK\x05\x06')
        return data[:i + 10] + b'\xff\xff' + data[i + 12:]
    with pytest.raises(ValueError, match='more than 65,534 entries'):
        pyopia_web.scan_zip(make_zip(IMAGES, to_zip64_marker))


def test_an_oversize_image_is_refused(monkeypatch):
    monkeypatch.setattr(pyopia_web, 'MAX_MEMBER_BYTES', 10)
    with pytest.raises(ValueError, match='larger than'):
        pyopia_web.scan_zip(make_zip([('big.pgm', b'x' * 11)]))


def test_the_total_over_all_zips_is_limited(monkeypatch):
    monkeypatch.setattr(pyopia_web, 'MAX_TOTAL_BYTES', 15)
    _, _, total = pyopia_web.scan_zip(make_zip([('a.pgm', b'x' * 10)]))
    with pytest.raises(ValueError, match='add up to more than'):
        pyopia_web.scan_zip(make_zip([('b.pgm', b'x' * 10)]), total)


def test_an_encrypted_zip_is_refused():
    def set_encrypted(data):
        i = data.rfind(b'PK\x01\x02')
        return data[:i + 8] + bytes([data[i + 8] | 1]) + data[i + 9:]
    with pytest.raises(ValueError, match='encrypted'):
        pyopia_web.scan_zip(make_zip([('a.pgm', b'x')], set_encrypted))


def test_names_are_cleaned_for_the_results_zip():
    assert pyopia_web.safe_stem('001-2043.pgm') == '001-2043'
    assert pyopia_web.safe_stem('../../etc/passwd.png') == '.._.._etc_passwd'
    assert pyopia_web.safe_stem('a b<c>.pgm') == 'a b_c_'
    assert len(pyopia_web.safe_stem('x' * 500 + '.pgm')) == 80
    key = pyopia_web.image_key({'index': 6, 'name': 'sub/x y.pgm'})
    assert key == 'focused/00007_sub_x y.png' and '/' not in key[len('focused/'):]


def test_spreadsheet_formulas_are_neutralised_in_the_csv():
    for text in ('=1+1', '+SUM(A1)', '-2', '@x', '\tcmd'):
        assert pyopia_web.csv_safe(text).startswith("'")
    assert pyopia_web.csv_safe('001-2043.pgm') == '001-2043.pgm'


def stats_frame():
    return pd.DataFrame({'equivalent_diameter': [5.0, 6.0], 'major_axis_length': [7.0, 8.0], 'minor_axis_length': [3.0, 4.0],
                         'feret_diameter_max': [8.0, 9.0], 'equivalent_diameter_area': [5.0, 6.0], 'minr': [0, 1], 'maxr': [10, 11], 'minc': [2, 3],
                         'maxc': [12, 13], 'timestamp': pd.to_datetime(['2026-01-01 00:00:01', '2026-01-01 00:00:01'])})


def test_particle_rows_carry_the_files_own_name_and_the_recording_time():
    analysis = pyopia_web.Analysis.__new__(pyopia_web.Analysis)
    analysis.s = {'optics': {'pixel_um': 4.4}}
    analysis.kind, analysis.labels = 'holo', []
    analysis.columns = pyopia_web.part_columns('holo')
    rows = analysis._part(stats_frame(), 'run/x.pgm')
    assert list(rows['file']) == ['run/x.pgm'] * 2 and rows['timestamp'].notna().all()
    assert np.allclose(rows['equivalent_diameter_um'], [22.0, 26.4])


def pgm_with_trailer(seconds=None, rows=4, cols=5):
    pixels = np.random.default_rng(6).integers(0, 256, size=(rows, cols), dtype=np.uint8)
    data = b'P5\n%d %d 255\n' % (cols, rows) + pixels.tobytes()
    return data + (int(seconds).to_bytes(4, 'little') if seconds is not None else b'')


def time_of(tmp_path, name, data):
    path = tmp_path / name
    path.write_bytes(data)
    return pyopia_web.file_time(str(path))


def test_embedded_recording_times_are_found(tmp_path):
    t = time_of(tmp_path, 'run-0042.pgm', pgm_with_trailer(1530900939))
    assert t == pd.Timestamp('2018-07-06 18:15:39.000042')


def test_a_time_in_a_d_name_is_found(tmp_path):
    assert time_of(tmp_path, 'D20260105T120000.250000.pgm', pgm_with_trailer()) == pd.Timestamp('2026-01-05 12:00:00.25')


def test_a_file_with_no_time_is_reported_as_having_none(tmp_path):
    assert time_of(tmp_path, 'holo.pgm', pgm_with_trailer()) is None
    assert time_of(tmp_path, 'img-001.pgm', pgm_with_trailer()) is None      # a name that looks numbered, but nothing embedded
    with pytest.raises(ValueError):
        (tmp_path / 'holo.pgm').write_bytes(pgm_with_trailer())
        pyopia_web.Load()({'filename': str(tmp_path / 'holo.pgm')})


def test_the_load_step_reads_the_image_as_well_as_the_time(tmp_path):
    path = tmp_path / 'D20260105T120000.pgm'
    path.write_bytes(pgm_with_trailer())
    data = pyopia_web.Load()({'filename': str(path)})
    assert data['imraw'].shape == (4, 5) and data['timestamp'] == pd.Timestamp('2026-01-05 12:00:00')


def test_work_file_names_are_safe():
    assert pyopia_web.safe_name('../../x y<z>.pgm') == 'x y_z_.pgm'
    assert pyopia_web.safe_name('') == 'image' and len(pyopia_web.safe_name('a' * 500)) == 200


def test_problem_with_gives_the_reason_a_file_cannot_be_analysed():
    assert pyopia_web.problem_with(pgm_with_trailer(1530900939), 'run-0042.pgm') is None            # an embedded time
    assert pyopia_web.problem_with(pgm_with_trailer(), 'D20260105T120000.pgm') is None             # a time in the name
    assert pyopia_web.problem_with(pgm_with_trailer(), 'holo.pgm') == 'no recording time found.'
    assert 'only 8-bit grey' in pyopia_web.problem_with(b'P5\n2 2 65535\n' + bytes(8), 'D20260105T120000.pgm')
    assert pyopia_web.problem_with(b'not an image', 'D20260105T120000.pgm') == 'not an image file that can be read.'


SETTINGS = {'optics': {'pixel_um': 4.4, 'wavelength_nm': 658, 'n': 1.33, 'offset_mm': 27}, 'depth': {'min_z': 0, 'max_z': 10, 'step_z': 5},
            'recon': {'stack_clean': 0.02, 'filter_option': 2},
            'focus': {'summary': 'max_map', 'threshold': 0.97, 'function': 'find_focus_imax', 'merge_radius': 2, 'increase_dof': False},
            'segment': {'threshold': 0.97, 'min_area': 12}, 'background': {'mode': 'pass', 'window': 1, 'divide': False},
            'output': {'focused_images': False, 'autosave_every': 0}}


def good(second):
    return f'D20260105T1200{second:02d}.pgm', pgm_with_trailer(rows=64, cols=64)


def test_a_bad_file_midway_is_skipped_and_the_run_carries_on(tmp_path):
    analysis = pyopia_web.Analysis(SETTINGS, str(tmp_path / 'work'))
    (n1, d1), (n2, d2), (n3, d3) = good(1), good(2), good(3)
    statuses = [analysis.run_file(n1, d1, 'first.pgm')['status'],
                analysis.run_file('holo.pgm', pgm_with_trailer(rows=64, cols=64))['status'],             # no recording time
                analysis.run_file(n2, d2, 'second.pgm')['status'],
                analysis.run_file('wide.pgm', b'P5\n2 2 65535\n' + bytes(8))['status'],                   # not 8-bit
                analysis.run_file(n3, d3, 'third.pgm')['status']]
    assert statuses == ['background', 'skipped', 'processed', 'skipped', 'processed']      # the skipped files built no background
    assert not list((tmp_path / 'work' / 'in').iterdir())
    summary, files = analysis.finish()
    assert (summary['files'], summary['used_for_background'], summary['processed'], summary['skipped']) == (5, 1, 2, 2)
    table = pd.read_csv(io.BytesIO(files['files.csv']), keep_default_na=False)
    assert list(table['file']) == ['first.pgm', 'holo.pgm', 'second.pgm', 'wide.pgm', 'third.pgm'] and list(table['index']) == [1, 2, 3, 4, 5]
    assert list(table['reason']) == ['', 'no recording time found.', '', table['reason'][3], '']
    assert 'only 8-bit grey' in table['reason'][3]


def test_a_file_that_cannot_be_read_from_a_zip_can_be_recorded_as_skipped(tmp_path):
    analysis = pyopia_web.Analysis(SETTINGS, str(tmp_path / 'work'))
    row = analysis.skip('run.zip/a.pgm', 'could not be read from the zip (BadZipFile).')
    assert row['status'] == 'skipped' and row['index'] == 0 and analysis.n_seen == 1 and analysis.n_used == 0


def test_a_bad_file_is_left_out_of_the_background(tmp_path):
    settings = {**SETTINGS, 'background': {'mode': 'all', 'window': 1, 'divide': False}}
    analysis = pyopia_web.Analysis(settings, str(tmp_path / 'work'))
    assert analysis.bg_add(*reversed(good(1))) is True
    assert analysis.bg_add(pgm_with_trailer(rows=64, cols=64), 'holo.pgm') is False
    analysis.bg_done()
    assert analysis._bgcount == 1


def test_a_resumed_run_counts_only_the_files_the_pipeline_was_given(tmp_path):
    analysis = pyopia_web.Analysis(SETTINGS, str(tmp_path / 'work'))
    rows = [{'index': 0, 'name': 'a', 'status': 'skipped', 'reason': 'x', 'particles': 0, 'seconds': 0.0},
            {'index': 1, 'name': 'b', 'status': 'background', 'reason': '', 'particles': 0, 'seconds': 1.0}]
    analysis.restore(analysis.zip_bytes({}), b'', rows, 0)
    assert analysis.n_seen == 2 and analysis.n_used == 1


def test_whole_number_settings_reach_pyopia_as_the_same_kind_of_number():
    """JavaScript cannot tell 10 from 10.0, so a setting typed as a whole number must not change what PyOPIA computes or writes."""
    steps = pyopia_web.pipeline_settings({**SETTINGS, 'depth': {'min_z': 0, 'max_z': 50, 'step_z': 10}}, '/w')['steps']
    assert all(isinstance(steps['initial'][k], float) for k in ('wavelength', 'n', 'offset', 'minZ', 'maxZ', 'stepZ'))
    assert isinstance(steps['reconstruct']['stack_clean'], float) and isinstance(steps['segmentation']['threshold'], float)
    assert isinstance(steps['segmentation']['minimum_area'], int) and isinstance(steps['correctbackground']['average_window'], int)


def test_a_file_name_that_only_looks_like_a_date_does_not_give_a_time(tmp_path):
    """pandas reads 01-2050 as January 2050; such a name must not become a recording time."""
    for name in ('001-2050.pgm', 'holo 01-2050.pgm', 'img_2024-05.pgm'):
        assert time_of(tmp_path, name, pgm_with_trailer()) is None, name           # a PGM with nothing embedded
    for name in ('001-2050.png', '001-2050.tif'):
        pixels = np.random.default_rng(7).integers(0, 256, size=(8, 9), dtype=np.uint8)
        buf = io.BytesIO()
        Image.fromarray(pixels).save(buf, 'PNG' if name.endswith('png') else 'TIFF')
        assert time_of(tmp_path, name, buf.getvalue()) is None, name


def test_only_the_d_form_gives_a_time_from_the_name(tmp_path):
    assert time_of(tmp_path, 'D20260105T120000.pgm', pgm_with_trailer()) == pd.Timestamp('2026-01-05 12:00:00')
    assert time_of(tmp_path, 'D20260105T120000.500000.pgm', pgm_with_trailer()) == pd.Timestamp('2026-01-05 12:00:00.5')
    assert time_of(tmp_path, 'D20261301T120000.pgm', pgm_with_trailer()) is None        # month 13
    assert time_of(tmp_path, 'X20260105T120000.pgm', pgm_with_trailer()) is None        # not the documented form


def test_only_particle_image_files_named_by_time_are_taken_from_a_checkpoint():
    ok = ['rois/D20180706T181659.002058.h5', 'rois/D20260105T120000.000000.h5']
    bad = ['rois/../out/x.h5', 'rois/D20180706T181659.002058.h5/x', '../rois/D20180706T181659.002058.h5', 'rois/notes.txt', 'rois/D20180706T181659.h5',
           'rois/D2018T1.002058.h5', '/rois/D20180706T181659.002058.h5']
    assert all(pyopia_web.ROI_ENTRY.fullmatch(n) for n in ok)
    assert not any(pyopia_web.ROI_ENTRY.fullmatch(n) for n in bad)


def test_project_metadata_is_cleaned_and_never_states_a_licence_by_default():
    blank = pyopia_web.project_metadata({})
    assert set(blank) == set(pyopia_web.METADATA_LIMITS) and set(blank.values()) == {'NOT_SPECIFIED'}
    given = {'title': '  A title\x07\n', 'station': 'S' * 500, 'license': 'CC BY 4.0', 'creator_email': 7, 'mystery': 'x'}
    got = pyopia_web.project_metadata({'metadata': given})
    assert got['title'] == 'A title' and got['license'] == 'CC BY 4.0'
    assert len(got['station']) == 100 and got['creator_email'] == 'NOT_SPECIFIED' and 'mystery' not in got
    assert pyopia_web.project_metadata({'metadata': 'not a dict'})['license'] == 'NOT_SPECIFIED'


def test_precision_defaults_to_single_and_double_is_passed_on():
    steps = pyopia_web.pipeline_settings(SETTINGS, '/w')['steps']
    assert steps['reconstruct']['dtype'] == 'float32'
    double = pyopia_web.pipeline_settings({**SETTINGS, 'recon': {**SETTINGS['recon'], 'dtype': 'float64'}}, '/w')['steps']
    assert double['reconstruct']['dtype'] == 'float64'
