# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
"""SilCam images are chosen by the user, so their headers are checked before the arrays are read, and a small synthetic run checks the
pipeline settings, the table columns, the classifier hand-over and the files a run writes, without any downloaded data."""
import io
import json
import os
import pathlib
import sys
import zipfile

import numpy as np
import pandas as pd
import pytest
from numpy.lib import format as npy
from PIL import Image

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / 'pysrc'))
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import pyopia_web  # noqa: E402
from test_classify import model_file  # noqa: E402


def npy_bytes(array):
    buf = io.BytesIO()
    np.save(buf, array)
    return buf.getvalue()


def npy_claiming(shape, dtype='|u1', body=b''):
    """A NumPy file whose header claims an array of this shape but which holds only `body`."""
    buf = io.BytesIO()
    npy.write_array_header_1_0(buf, {'descr': dtype, 'fortran_order': False, 'shape': shape})
    return buf.getvalue() + body


def blobs_for(i):
    """No particles in the first two images, which build the background, then one particle, and two in every other image after that."""
    return () if i < 2 else ((30, 30), (60, 55)) if i % 2 else ((30, 30),)


def picture(seed, blobs=((30, 30),), size=96):
    rng = np.random.default_rng(seed)
    im = np.clip(rng.normal(230, 2, (size, size, 3)), 0, 255)
    yy, xx = np.mgrid[0:size, 0:size]
    for y, x in blobs:
        im[(yy - y) ** 2 + (xx - x) ** 2 < 49] = (60, 40, 30)
    return npy_bytes(im.astype(np.uint8))


def test_a_good_silcam_file_is_accepted():
    pyopia_web.check_silcam(npy_bytes(np.zeros((20, 30, 3), np.uint8)), 'D20220608T184237.407722.silc')
    pyopia_web.check_silcam(npy_bytes(np.zeros((20, 30), np.uint8)), 'D20220608T184237.407722.bsilc')
    pyopia_web.check_silcam(npy_bytes(np.zeros((20, 30, 1), np.uint8)), 'D20220608T184237.407722.bsilc')
    out = io.BytesIO()
    Image.new('RGB', (40, 30)).save(out, 'BMP')
    pyopia_web.check_silcam(out.getvalue(), 'D20220608T184237.407722.bmp')


@pytest.mark.parametrize('name, data, why', [
    ('a.png', npy_bytes(np.zeros((20, 20, 3), np.uint8)), 'not a SilCam image'),
    ('a.silc', b'not a numpy file', 'header'),
    ('a.silc', npy_bytes(np.zeros((20, 20, 3), np.float64)), '8-bit'),
    ('a.silc', npy_bytes(np.zeros((20, 20, 4), np.uint8)), 'height x width x 3'),
    ('a.silc', npy_bytes(np.zeros((20, 20), np.uint8)), 'height x width x 3'),
    ('a.bsilc', npy_bytes(np.zeros((20, 20, 3), np.uint8)), 'height x width'),
    ('a.silc', npy_bytes(np.zeros((8, 8, 3), np.uint8)), 'outside what this page reads'),
    ('a.silc', npy_claiming((100000, 100000, 3), body=b'x' * 10), 'not the length'),
    ('a.silc', npy_claiming((30000, 30000, 3), body=b'x' * 10), 'not the length'),
    ('a.silc', npy_claiming((20, 20, 3), body=b'x' * 10), 'not the length'),
    ('a.silc', npy_bytes(np.zeros((5000, 5000, 3), np.uint8)), 'outside what this page reads'),
    ('a.silc', npy_claiming((20, 20, 3), dtype='|O', body=b'x' * 1200), '8-bit'),
])
def test_files_that_are_not_what_they_claim_are_refused_before_they_are_read(name, data, why):
    with pytest.raises(ValueError, match=why):
        pyopia_web.check_silcam(data, name)


def test_bitmaps_must_be_colour():
    grey = io.BytesIO()
    Image.new('L', (40, 30)).save(grey, 'BMP')
    with pytest.raises(ValueError, match='colour'):
        pyopia_web.check_silcam(grey.getvalue(), 'a.bmp')
    with pytest.raises(ValueError, match='read'):
        pyopia_web.check_silcam(b'BMxxxx', 'a.bmp')


def test_a_silcam_image_is_read_as_pyopia_reads_it():
    raw = np.random.default_rng(2).integers(0, 255, (24, 20, 3), dtype=np.uint8)
    im = pyopia_web.read_silcam(npy_bytes(raw), 'D20220608T184237.407722.silc')
    assert im.shape == (24, 20, 3) and im.dtype == np.float64 and np.array_equal(im, raw / 255)


def test_bayer_and_bitmap_images_are_read_as_colour():
    bayer = np.random.default_rng(3).integers(10, 240, (32, 40), dtype=np.uint8)
    im = pyopia_web.read_silcam(npy_bytes(bayer), 'D20220608T184237.407722.bsilc')
    assert im.shape == (32, 40, 3) and im.dtype == np.float64 and 0 <= im.min() and im.max() <= 1
    assert np.isclose(im[0, 0, 0], bayer[0, 0] / 255)                 # a red pixel of the Bayer pattern keeps its value
    out = io.BytesIO()
    Image.fromarray(np.random.default_rng(4).integers(0, 255, (24, 20, 3), dtype=np.uint8)).save(out, 'BMP')
    bmp = pyopia_web.read_silcam(out.getvalue(), 'D20220608T184237.407722.bmp')
    assert bmp.shape == (24, 20, 3) and bmp.dtype == np.float64


def test_the_recording_time_of_a_silcam_image_comes_from_its_name_alone():
    ok = npy_bytes(np.zeros((20, 20, 3), np.uint8))
    assert pyopia_web.problem_with(ok, 'D20220608T184237.407722.silc', 'silcam') is None
    assert pyopia_web.problem_with(ok, 'D20220608T184237.silc', 'silcam') is None
    assert pyopia_web.problem_with(ok, 'picture.silc', 'silcam') == 'no recording time found.'
    assert pyopia_web.problem_with(ok, 'D20221301T184237.silc', 'silcam') == 'no recording time found.'          # not a month
    assert 'not a SilCam image' in pyopia_web.problem_with(ok, 'D20220608T184237.pgm', 'silcam')
    assert 'height x width x 3' in pyopia_web.problem_with(npy_bytes(np.zeros((20, 20), np.uint8)), 'D20220608T184237.silc', 'silcam')
    assert pyopia_web.suffixes_for('silcam') == pyopia_web.SILCAM_SUFFIXES and pyopia_web.suffixes_for('holo') == pyopia_web.IMAGE_SUFFIXES
    assert pyopia_web.kind_of({}) == 'holo' and pyopia_web.kind_of({'instrument': {'kind': 'silcam'}}) == 'silcam'
    assert pyopia_web.kind_of({'instrument': {'kind': 'other'}}) == 'holo'


def test_zips_list_only_the_files_of_the_kind_of_images():
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w') as z:
        for name in ('a/D20220608T184237.407722.silc', 'a/D20220608T184238.407722.bsilc', 'a/x.pgm', 'a/y.bmp', '__MACOSX/a/z.silc'):
            z.writestr(name, b'x')
    _, silcam, _ = pyopia_web.scan_zip(io.BytesIO(buf.getvalue()), 0, pyopia_web.suffixes_for('silcam'))
    _, holo, _ = pyopia_web.scan_zip(io.BytesIO(buf.getvalue()), 0, pyopia_web.suffixes_for('holo'))
    assert sorted(m[1] for m in silcam) == ['D20220608T184237.407722.silc', 'D20220608T184238.407722.bsilc', 'y.bmp']      # and not the macOS metadata
    assert [m[1] for m in holo] == ['x.pgm']


SETTINGS = {'instrument': {'kind': 'silcam'}, 'optics': {'pixel_um': 28.0, 'path_length_mm': 40.0}, 'segment': {'threshold': 0.85, 'min_area': 12},
            'background': {'mode': 'accurate', 'window': 2, 'divide': True}, 'output': {'focused_images': False, 'autosave_every': 5}, 'profile': None,
            'metadata': {'title': 'Synthetic'}}


def test_silcam_pipeline_settings_follow_pyopias_own_example_configuration():
    s = pyopia_web.pipeline_settings(SETTINGS, '/w', classifier=True)
    assert list(s['steps']) == ['classifier', 'load', 'correctbackground', 'imageprep', 'segmentation', 'statextract', 'output']
    assert s['general']['pixel_size'] == 28.0 and s['general']['path_length'] == 40.0
    assert s['steps']['classifier'] == {'pipeline_class': 'pyopia_web_classify.Classifier', 'model_path': '/w/model.keras'}
    assert s['steps']['segmentation']['segment_source'] == 'im_minimum' and s['steps']['statextract']['roi_source'] == 'imref'
    assert s['steps']['statextract']['export_outputpath'] == 'rois' and s['steps']['correctbackground']['divide_bg'] is True
    assert 'classifier' not in pyopia_web.pipeline_settings(SETTINGS, '/w')['steps']
    everything = pyopia_web.pipeline_settings({**SETTINGS, 'background': {'mode': 'all', 'window': 5, 'divide': False}}, '/w')
    assert (everything['steps']['correctbackground']['bgshift_function'], everything['steps']['correctbackground']['average_window']) == ('pass', 1)
    from pyopia.instrument import silcam
    stock = silcam.generate_config('/w/in/*', '/w/model.keras', '/w/out', 'stats')['steps']
    ours = pyopia_web.pipeline_settings(SETTINGS, '/w')['steps']
    for step in ('correctbackground', 'imageprep', 'segmentation', 'statextract', 'output'):          # the same PyOPIA steps; only the load step is this page's
        assert ours[step]['pipeline_class'] == stock[step]['pipeline_class'], step
    assert stock['load']['pipeline_class'] == 'pyopia.instrument.silcam.SilCamLoad' and ours['load']['pipeline_class'] == 'pyopia_web.SilcamLoad'


def test_the_columns_of_the_particle_table_follow_the_kind_of_images():
    assert 'depth_mm' in pyopia_web.part_columns('holo') and 'focus_plane' in pyopia_web.part_columns('holo')
    silcam = pyopia_web.part_columns('silcam', ['a', 'b'])
    assert 'depth_mm' not in silcam and silcam[-3:] == ['predicted_class', 'probability_a', 'probability_b']


def run(tmp_path, model=None, settings=SETTINGS, names=None):
    names = names or [f'D20220608T18423{i}.000000.silc' for i in range(4)]
    a = pyopia_web.Analysis(settings, str(tmp_path / 'w'), model=model)
    rows = [a.run_file(n, picture(i, blobs_for(i))) for i, n in enumerate(names)]
    return a, rows, *a.finish()


def test_a_synthetic_silcam_run_finds_the_particles_and_writes_the_files(tmp_path):
    a, rows, summary, files = run(tmp_path)
    assert [r['status'] for r in rows] == ['background', 'background', 'processed', 'processed']
    assert [r['particles'] for r in rows[2:]] == [1, 2]
    table = pd.read_csv(io.BytesIO(files['particles.csv']))
    assert len(table) == summary['particles'] == 3 and 'depth_mm' not in table
    assert list(table.file.unique()) == [r['name'] for r in rows[2:]]
    assert 'rois/D20220608T184232.000000.h5' in files and 'stats-STATS.nc' in files and 'focused/' not in ''.join(files)
    assert summary['image_shape'] == [96, 96] and summary['sample_volume_litres_per_image'] == pytest.approx(96 * 28 / 1000 * 96 * 28 / 1000 * 40 * 1e-6)
    record = json.loads(files['processing.json'])
    assert record['classifier'] is None and list(record['pyopia_pipeline']['steps'])[0] == 'load'
    png, info = a.montage(size=256, count=10)
    assert info['layout'] == 'square' and Image.open(io.BytesIO(png)).size == (256, 256) and Image.open(io.BytesIO(png)).mode == 'RGB'


def test_a_classifier_adds_a_class_and_the_probability_of_each_class(tmp_path):
    a, rows, summary, files = run(tmp_path, model=model_file())
    table = pd.read_csv(io.BytesIO(files['particles.csv']))
    assert {'predicted_class', 'probability_a', 'probability_b', 'probability_c'} <= set(table.columns)
    assert table.predicted_class.isin(['a', 'b', 'c']).all()
    assert np.allclose(table[['probability_a', 'probability_b', 'probability_c']].sum(axis=1), 1, atol=2e-4)
    assert sum(summary['class_counts'].values()) == summary['particles'] and set(summary['class_counts']) == {'a', 'b', 'c'}
    record = json.loads(files['processing.json'])
    assert record['classifier']['classes'] == ['a', 'b', 'c'] and len(record['classifier']['sha256']) == 64
    assert record['pyopia_pipeline']['steps']['classifier']['pipeline_class'] == 'pyopia_web_classify.Classifier'
    assert os.path.exists(tmp_path / 'w' / 'model.keras')


def test_a_classifier_that_is_not_one_stops_the_run_before_it_starts(tmp_path):
    import pyopia_web_classify
    with pytest.raises(pyopia_web_classify.ModelError, match='not a .keras'):
        pyopia_web.Analysis(SETTINGS, str(tmp_path / 'w'), model=b'not a model')
    with pytest.raises(ValueError, match='only with SilCam'):
        pyopia_web.Analysis({**SETTINGS, 'instrument': {'kind': 'holo'}}, str(tmp_path / 'w2'), model=model_file())


def test_unreadable_or_untimed_silcam_files_are_skipped_and_the_run_carries_on(tmp_path):
    names = ['D20220608T184230.000000.silc', 'D20220608T184231.000000.silc', 'D20220608T184231.500000.silc', 'plain.silc', 'D20220608T184232.000000.silc']
    a = pyopia_web.Analysis(SETTINGS, str(tmp_path / 'w'))
    rows = []
    for i, n in enumerate(names):
        data = npy_claiming((100000, 100000, 3), body=b'x') if i == 2 else picture(i, blobs_for(i))
        rows.append(a.run_file(n, data))
    assert [r['status'] for r in rows] == ['background', 'background', 'skipped', 'skipped', 'processed']
    assert 'not the length' in rows[2]['reason'] and rows[3]['reason'] == 'no recording time found.'
    summary, files = a.finish()
    assert summary['skipped'] == 2 and summary['processed'] == 1
    table = pd.read_csv(io.BytesIO(files['files.csv']))
    assert list(table.status) == ['background', 'background', 'skipped', 'skipped', 'processed']


def test_a_resumed_silcam_run_gives_what_an_uninterrupted_run_gives(tmp_path):
    names = [f'D20220608T18423{i}.000000.silc' for i in range(6)]
    pics = [picture(i, blobs_for(i)) for i in range(6)]
    whole = pyopia_web.Analysis(SETTINGS, str(tmp_path / 'whole'))
    for n, d in zip(names, pics):
        whole.run_file(n, d)
    sw, fw = whole.finish()
    first = pyopia_web.Analysis(SETTINGS, str(tmp_path / 'first'))
    for n, d in zip(names[:4], pics[:4]):
        first.run_file(n, d)
    sf, ff = first.finish()
    second = pyopia_web.Analysis(SETTINGS, str(tmp_path / 'second'))
    second.restore(pyopia_web.Analysis.zip_bytes(ff), first.state_bytes(), sf['files_table'], sf['total_seconds'])
    for n, d in zip(names[2:4], pics[2:4]):                       # the background is rebuilt from the two files before the stopping point
        second.bg_add(d, n)
    second.bg_done()
    for n, d in zip(names[4:], pics[4:]):
        second.run_file(n, d)
    sr, fr = second.finish()
    assert fr['particles.csv'] == fw['particles.csv'] and fr['size_distribution.csv'] == fw['size_distribution.csv']
    assert sorted(k for k in fr if k.startswith('rois/')) == sorted(k for k in fw if k.startswith('rois/'))


def test_without_a_background_every_file_is_analysed_and_the_step_is_pyopias_own_none(tmp_path):
    settings = {**SETTINGS, 'background': {'mode': 'none', 'window': 5, 'divide': True}}
    assert pyopia_web.pipeline_settings(settings, '/w')['steps']['correctbackground'] == {'pipeline_class': 'pyopia.background.CorrectBackgroundNone'}
    holo = pyopia_web.pipeline_settings({
        **settings, 'instrument': {'kind': 'holo'}, 'optics': {'pixel_um': 4.4, 'wavelength_nm': 658, 'n': 1.33, 'offset_mm': 27},
        'depth': {'min_z': 0, 'max_z': 10, 'step_z': 5}, 'recon': {'stack_clean': 0.02, 'filter_option': 2},
        'focus': {'summary': 'max_map', 'threshold': 0.97, 'function': 'find_focus_imax', 'merge_radius': 2, 'increase_dof': False}}, '/w')
    assert holo['steps']['correctbackground'] == {'pipeline_class': 'pyopia.background.CorrectBackgroundNone'}
    a = pyopia_web.Analysis(settings, str(tmp_path / 'w'))
    rows = [a.run_file(f'D20220608T18423{i}.000000.silc', picture(i, blobs_for(i))) for i in range(2)]
    assert [r['status'] for r in rows] == ['processed', 'processed']
    summary, _ = a.finish()
    assert summary['used_for_background'] == 0 and summary['processed'] == 2


def test_the_size_of_an_image_is_read_from_its_header():
    assert pyopia_web.image_size(npy_bytes(np.zeros((20, 30, 3), np.uint8)), 'D20220608T184237.407722.silc', 'silcam') == [30, 20]      # width, height
    assert pyopia_web.image_size(b'P5\n5 4 255\n' + bytes(20), 'D20260105T120000.pgm', 'holo') == [5, 4]
    assert pyopia_web.image_size(b'not an image', 'D20260105T120000.pgm', 'holo') is None
    assert pyopia_web.image_size(b'x', 'D20220608T184237.407722.silc', 'silcam') is None


def test_a_centred_background_is_made_from_the_nearest_files_either_side_and_every_file_is_analysed(tmp_path):
    settings = {**SETTINGS, 'background': {'mode': 'centred', 'window': 3, 'divide': True}}
    step = pyopia_web.pipeline_settings(settings, '/w')['steps']['correctbackground']
    assert step == {'pipeline_class': 'pyopia.background.CorrectBackgroundCentred', 'load_function': 'pyopia_web.load_staged', 'average_window': 3,
                    'divide_bg': True, 'image_source': 'imraw'}
    assert pyopia_web.pipeline_settings(settings, '/w')['general']['raw_files'] == '/w/in/*/*'
    n = 7
    names = [f'D20220608T18423{i}.000000.silc' for i in range(n)]
    pics = [picture(i, blobs_for(i)) for i in range(n)]
    images = [pyopia_web.read_silcam(d, nm) for d, nm in zip(pics, names)]
    a = pyopia_web.Analysis(settings, str(tmp_path / 'w'))
    a.plan(names)
    staged = -1
    for i in range(n):                                       # the page sends the files that may be neighbours before each file
        for j in range(max(staged + 1, i - 3), min(n - 1, i + 3) + 1):
            a.stage(j, pics[j])
            staged = j
        row = a.run_file(names[i], pics[i])
        assert row['status'] == 'processed'
        near = sorted((j for j in range(n) if j != i), key=lambda j: (abs(j - i), j))[:3]
        assert np.allclose(a.pipe.data['imbg'], np.mean([images[j] for j in near], axis=0), rtol=0, atol=1e-12), i
    summary, _ = a.finish()
    assert summary['used_for_background'] == 0 and summary['processed'] == n
    assert not pyopia_web.STAGE or all(isinstance(v, bytes) for v in pyopia_web.STAGE.values())
