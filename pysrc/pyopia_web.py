# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
"""Batch analysis for the pyopia-web page: PyOPIA's holography pipeline over a list of files.

The pipeline is PyOPIA's own (background correction, reconstruction, focus, segmentation, statistics and the NetCDF stats
file), configured from the settings of the page. This module feeds it one image at a time and collects the results.
"""
import gc
import io
import json
import os
import re
import time
from datetime import datetime, timezone
import zipfile

import numpy as np
import pandas as pd

# limits on archives chosen by the user, so a hostile or damaged zip cannot exhaust the browser's memory
MAX_ZIP_ENTRIES = 65534                  # a zip with more entries needs the zip64 format and is refused
MAX_MEMBER_BYTES = 256 * 1024 ** 2       # one image inside a zip
MAX_TOTAL_BYTES = 32 * 1024 ** 3         # all the images in all the zips chosen
IMAGE_SUFFIXES = ('.pgm', '.tif', '.tiff', '.png')
SILCAM_SUFFIXES = ('.silc', '.bsilc', '.bmp')      # NumPy arrays of 8-bit colour or Bayer pixels, and colour bitmaps
MAX_PIXELS = 16_000_000                            # one image: a colour image of this size takes 400 MB as PyOPIA reads it
TABLE_KEYS = ('index', 'name', 'status', 'reason', 'particles', 'seconds')      # what the page keeps of each file's row
PROPS = ['major_axis_length', 'minor_axis_length', 'equivalent_diameter', 'feret_diameter_max', 'equivalent_diameter_area']
PART_COLUMNS = ['file', 'timestamp', 'depth_mm', 'focus_plane', 'equivalent_diameter_um', 'major_axis_um', 'minor_axis_um',
                'feret_max_um', 'area_equivalent_diameter_um', 'x_px', 'y_px']


def part_columns(kind, labels=()):
    """The columns of the particle table: holograms give a depth and a focus plane, SilCam images do not, and a classifier adds its class and
    the probability of each class."""
    cols = [c for c in PART_COLUMNS if kind == 'holo' or c not in ('depth_mm', 'focus_plane')]
    return cols + (['predicted_class'] + [f'probability_{label}' for label in labels] if labels else [])


def versions():
    """Versions of PyOPIA and of the libraries under it, and which wheel this copy of PyOPIA came from."""
    import sys
    import numpy
    import pyopia
    import scipy
    import skimage
    try:
        with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'build_info.json')) as fh:
            info = json.load(fh)
    except (OSError, ValueError):
        info = {}
    return {'pyopia': pyopia.__version__, 'source': info.get('source') or None, 'distribution': info.get('distribution') or None,
            'wheel_sha256': info.get('wheel_sha256') or None, 'python': sys.version.split()[0], 'numpy': numpy.__version__,
            'scipy': scipy.__version__, 'pandas': pd.__version__, 'scikit-image': skimage.__version__}


def environment():
    """Everything that decides the numbers: Python, the platform, Pyodide when there is one, and every installed package with its version."""
    import sys
    from importlib import metadata
    pyodide = None
    try:
        import pyodide as _pyodide
        pyodide = _pyodide.__version__
    except ImportError:
        pass
    packages = {}
    for d in metadata.distributions():
        name = d.metadata['Name']
        if name:
            packages[name.lower().replace('_', '-')] = d.version
    return {'python': sys.version.split()[0], 'platform': sys.platform, 'pyodide': pyodide, 'packages': dict(sorted(packages.items()))}


# the particle image files PyOPIA names by recording time, as they are kept in the results zip
ROI_ENTRY = re.compile(r'rois/D\d{8}T\d{6}\.\d{6}\.h5')

# the descriptive attributes written into the results file, with the longest text allowed for each
METADATA_LIMITS = {'title': 200, 'project_name': 100, 'instrument': 100, 'station': 100, 'creator_name': 100, 'creator_email': 100,
                   'creator_url': 200, 'institution': 100, 'license': 200}


def project_metadata(s):
    """The results file's descriptive attributes from the page's settings: plain printable text up to a limit, and NOT_SPECIFIED where blank.
    PyOPIA's own default licence is not used, so the file never states a licence its maker did not choose."""
    given = s.get('metadata') if isinstance(s.get('metadata'), dict) else {}
    out = {}
    for key, limit in METADATA_LIMITS.items():
        value = given.get(key)
        value = ''.join(c for c in value if c.isprintable())[:limit].strip() if isinstance(value, str) else ''
        out[key] = value or 'NOT_SPECIFIED'
    return out


def kind_of(s):
    """The kind of images a run is for, from the page's settings: 'holo', or 'silcam'. Settings from before there was a choice are holograms."""
    kind = (s.get('instrument') or {}).get('kind') if isinstance(s, dict) else None
    return kind if kind in ('holo', 'silcam') else 'holo'


def suffixes_for(kind):
    return SILCAM_SUFFIXES if kind == 'silcam' else IMAGE_SUFFIXES


STAGE = {}      # file path in the work folder -> the file's bytes, put there by Analysis.stage for the centred background to read once


def load_staged(path):
    """The load function of the centred background step: the image a file's staged bytes hold (the files of a run are not on disk, only
    placeholders of them are, so the page hands over the bytes of each file before it is wanted). Read once, then forgotten."""
    data = STAGE.pop(path, None)
    if data is None:
        raise ValueError('the file was not staged')
    name = os.path.basename(path)
    kind = 'silcam' if os.path.splitext(name)[1].lower() in SILCAM_SUFFIXES else 'holo'
    reason = problem_with(data, name, kind)
    if reason:
        raise ValueError(reason)
    return read_silcam(data, name) if kind == 'silcam' else read_image(data, name)


def raw_files(workdir, b):
    """Where the run's files are: one folder for all of them, or (centred) a folder for each, so that PyOPIA's sorted file list is the page's order."""
    return workdir + ('/in/*/*' if b['mode'] == 'centred' else '/in/*')


def background_step(b, mode, window, image_source):
    """The background correction step: none at all (the image goes on as it is), or PyOPIA's own with a moving, centred or static background."""
    if b['mode'] == 'none':
        return {'pipeline_class': 'pyopia.background.CorrectBackgroundNone'}
    if b['mode'] == 'centred':
        step = {'pipeline_class': 'pyopia.background.CorrectBackgroundCentred', 'load_function': 'pyopia_web.load_staged',
                'average_window': int(window), 'divide_bg': bool(b['divide'])}
        if image_source:
            step['image_source'] = image_source
        return step
    step = {'pipeline_class': 'pyopia.background.CorrectBackgroundAccurate', 'bgshift_function': mode, 'average_window': int(window),
            'divide_bg': bool(b['divide'])}
    if image_source:
        step['image_source'] = image_source
    return step


def pipeline_settings(s, workdir, classifier=False):
    """PyOPIA pipeline settings (the dict PyOPIA reads from a TOML file) for the page's settings `s`."""
    if kind_of(s) == 'silcam':
        return silcam_settings(s, workdir, classifier)
    o, d, r, f, g, b = s['optics'], s['depth'], s['recon'], s['focus'], s['segment'], s['background']
    # "all": one static background made from every selected file before the run, so no file is spent building it
    mode, window = ('pass', 1) if b['mode'] == 'all' else (b['mode'], b['window'])
    return {
        'general': {'raw_files': raw_files(workdir, b), 'pixel_size': float(o['pixel_um']), 'threads': 1},
        'steps': {
            'initial': {'pipeline_class': 'pyopia.instrument.holo.Initial', 'wavelength': float(o['wavelength_nm']), 'n': float(o['n']),
                        'offset': float(o['offset_mm']), 'minZ': float(d['min_z']), 'maxZ': float(d['max_z']), 'stepZ': float(d['step_z'])},
            'load': {'pipeline_class': 'pyopia_web.Load'},
            'correctbackground': background_step(b, mode, window, None),
            'reconstruct': {'pipeline_class': 'pyopia.instrument.holo.Reconstruct', 'stack_clean': float(r['stack_clean']),
                            'forward_filter_option': r['filter_option'], 'inverse_output_option': 0,
                            'dtype': r.get('dtype', 'float32')},
            'focus': {'pipeline_class': 'pyopia.instrument.holo.Focus', 'stacksummary_function': f['summary'], 'threshold': float(f['threshold']),
                      'focus_function': f['function'], 'increase_depth_of_field': bool(f['increase_dof']),
                      'merge_adjacent_particles': int(f['merge_radius'])},
            'segmentation': {'pipeline_class': 'pyopia.process.Segment', 'threshold': float(g['threshold']), 'minimum_area': int(g['min_area']),
                             'segment_source': 'im_focussed', 'segmentation_method': 'fast'},
            'statextract': {'pipeline_class': 'pyopia.process.CalculateStats', 'export_outputpath': 'rois', 'propnames': PROPS,
                            'roi_source': 'im_focussed'},
            'mergeholostats': {'pipeline_class': 'pyopia.instrument.holo.MergeStats'},
            'output': {'pipeline_class': 'pyopia.io.StatsToDisc', 'output_datafile': workdir + '/out/stats',
                       'project_metadata_file': workdir + '/metadata.json'},
        },
    }


def silcam_settings(s, workdir, classifier):
    """The same, for SilCam images, as PyOPIA's own example configuration for them (pyopia.instrument.silcam.generate_config)."""
    o, g, b = s['optics'], s['segment'], s['background']
    mode, window = ('pass', 1) if b['mode'] == 'all' else (b['mode'], b['window'])
    steps = {}
    if classifier:
        steps['classifier'] = {'pipeline_class': 'pyopia_web_classify.Classifier', 'model_path': workdir + '/model.keras'}
    steps.update({
        'load': {'pipeline_class': 'pyopia_web.SilcamLoad'},
        'correctbackground': background_step(b, mode, window, 'imraw'),
        'imageprep': {'pipeline_class': 'pyopia.instrument.silcam.ImagePrep', 'image_level': 'im_corrected'},
        'segmentation': {'pipeline_class': 'pyopia.process.Segment', 'threshold': float(g['threshold']), 'minimum_area': int(g['min_area']),
                         'segment_source': 'im_minimum', 'segmentation_method': 'fast'},
        'statextract': {'pipeline_class': 'pyopia.process.CalculateStats', 'export_outputpath': 'rois', 'propnames': PROPS, 'roi_source': 'imref'},
        'output': {'pipeline_class': 'pyopia.io.StatsToDisc', 'output_datafile': workdir + '/out/stats', 'project_metadata_file': workdir + '/metadata.json'},
    })
    return {'general': {'raw_files': raw_files(workdir, b), 'pixel_size': float(o['pixel_um']), 'path_length': float(o['path_length_mm']), 'threads': 1},
            'steps': steps}


def zip_entry_count(fileobj):
    """The number of entries a zip file declares, read from its end record before the file is opened (opening reads them all)."""
    fileobj.seek(0, 2)
    size = fileobj.tell()
    fileobj.seek(max(0, size - 65557))
    tail = fileobj.read()
    i = tail.rfind(b'PK\x05\x06')
    if i < 0 or len(tail) - i < 22:
        raise ValueError("not a zip file that can be read.")
    return int.from_bytes(tail[i + 10:i + 12], 'little')


def scan_zip(fileobj, total_bytes=0, suffixes=IMAGE_SUFFIXES):
    """Open a zip and list its image members as (path in the zip, file name, size), refusing archives over the limits.
    Returns (ZipFile, members, total_bytes), where the total counts this zip's images on top of `total_bytes`."""
    count = zip_entry_count(fileobj)
    if count > MAX_ZIP_ENTRIES:
        raise ValueError(f"the zip has more than {MAX_ZIP_ENTRIES:,} entries, which is more than this page will read.")
    fileobj.seek(0)
    z = zipfile.ZipFile(fileobj)
    members = []
    for info in z.infolist():
        base = info.filename.rsplit('/', 1)[-1]
        if info.is_dir() or info.filename.startswith('__MACOSX') or base.startswith('._') or not base.lower().endswith(suffixes):
            continue
        if info.flag_bits & 0x1:
            raise ValueError(f"{info.filename}: the zip is encrypted.")
        if info.file_size > MAX_MEMBER_BYTES:
            raise ValueError(f"{info.filename}: larger than the {MAX_MEMBER_BYTES // 1024 ** 2} MB this page reads for one image.")
        total_bytes += info.file_size
        if total_bytes > MAX_TOTAL_BYTES:
            raise ValueError(f"the images in the zips add up to more than {MAX_TOTAL_BYTES // 1024 ** 3} GB, which is more than this page will read.")
        members.append((info.filename, base, info.file_size))
    return z, members, total_bytes


def safe_stem(name, limit=80):
    """A file name without its extension, with anything but letters, digits, dot, dash, underscore and space replaced, for use in a zip."""
    return re.sub(r'[^A-Za-z0-9._ -]', '_', os.path.splitext(name)[0])[:limit] or 'image'


def csv_safe(text):
    """Text for a CSV cell. A spreadsheet runs a cell that starts with = + - @ or a control character as a formula, so those get a quote."""
    return "'" + text if text[:1] in ('=', '+', '-', '@', '\t', '\r') else text


def image_key(row):
    """Where a file's focused image sits in the results zip: numbered, so equal file names from different folders cannot collide."""
    return f"focused/{row['index'] + 1:05d}_{safe_stem(row['name'])}.png"


def safe_name(name):
    """A file name that is safe to create in the work folder: no folders, and only letters, digits, dot, dash, underscore and space."""
    return re.sub(r'[^A-Za-z0-9._ -]', '_', os.path.basename(name))[:200] or 'image'


NAME_TIME = re.compile(r'^D\d{8}T\d{6}(?:\.\d{1,6})?$')       # D<yyyymmddThhmmss>[.<fraction>], the file name form PyOPIA documents


class Load:
    """PyOPIA's Load step, with a stricter idea of where a recording time comes from. A file named D<yyyymmddThhmmss> takes its time from
    the name. Any other file takes it only from information embedded in the image, which PyOPIA's own step finds. PyOPIA's step also
    reads any file name that pandas can turn into a date (so 001-2050 becomes January 2050), and stops with an error on a PGM file with
    no embedded information, so here the name cannot supply a time except in the D form, and a file with no time is refused."""
    def __call__(self, data):
        from pyopia.instrument import holo
        path = data['filename']
        stem = os.path.splitext(os.path.basename(path))[0]
        if NAME_TIME.match(stem):
            data['timestamp'] = pd.to_datetime(stem[1:])          # a ValueError if the digits are not a real date and time
            data['imraw'] = holo.load_image(path)
            return data
        try:
            data = holo.Load(prefix_chars=len(stem) + 1)(data)    # no name can give a time now (an empty one reads as NaT), so only an embedded time can
        except Exception:
            data['timestamp'] = pd.NaT
        if pd.isna(data['timestamp']):
            raise ValueError("no recording time found.")
        return data


def file_time(path):
    """The recording time the pipeline's Load step will find for this file, or None if it finds none."""
    try:
        return Load()({'filename': path})['timestamp']
    except ValueError:
        return None


def problem_with(data, name, kind='holo'):
    """Why a file cannot be analysed, or None: a hologram must be an 8-bit grey image with a recording time. The file is looked at under the
    name it will have in the pipeline, because PyOPIA reads part of an embedded time from the file name. A SilCam image must pass check_silcam
    and have its time in its name."""
    if kind == 'silcam':
        try:
            check_silcam(data, name)
        except ValueError as e:
            return str(e)
        stem = os.path.splitext(os.path.basename(name))[0]
        try:
            if NAME_TIME.match(stem):
                pd.to_datetime(stem[1:])                    # the digits must be a real date and time, as the load step will find
                return None
        except ValueError:
            pass
        return "no recording time found."
    import shutil
    import tempfile
    folder = tempfile.mkdtemp()
    try:
        check_grey8(data)
        path = os.path.join(folder, safe_name(name))
        with open(path, 'wb') as fh:
            fh.write(data)
        return None if file_time(path) is not None else "no recording time found."
    except ValueError as e:
        return str(e)
    finally:
        shutil.rmtree(folder, ignore_errors=True)


def check_grey8(data):
    """Raise ValueError unless the file is an 8-bit grey image. PyOPIA's loader divides by 255 and does not check, so a 16-bit image
    would load with values up to 257 and a colour image as three channels."""
    from PIL import Image
    try:
        image = Image.open(io.BytesIO(data))              # reads the header only
        mode, (width, height) = image.mode, image.size
    except Exception:
        raise ValueError("not an image file that can be read.") from None
    if mode != 'L':
        raise ValueError(f"only 8-bit grey images are supported (this one is image mode {mode}).")
    if width * height > MAX_PIXELS:                       # a small file can declare a huge image, which would be decoded in full
        raise ValueError(f"the image is {width} x {height} pixels, more than the {MAX_PIXELS // 10 ** 6} million this page reads.")


def read_image(data, name):
    """An image as PyOPIA's own loader reads it (8-bit grey divided by 255, float64). The bytes go to a file for
    pyopia.instrument.holo.load_image, so the background and the pipeline decode images the same way."""
    import tempfile
    from pyopia.instrument.holo import load_image
    check_grey8(data)
    with tempfile.NamedTemporaryFile(suffix=os.path.splitext(name)[1] or '.pgm', delete=False) as fh:
        fh.write(data)
    try:
        return load_image(fh.name)
    finally:
        os.remove(fh.name)


def check_silcam(data, name):
    """Raise ValueError unless the file is a SilCam image of a kind and size this page reads. A .silc or .bsilc file is a NumPy array: its header
    is read here, without reading the array, and the array must be 8-bit, of a sane size and exactly as long as the header says, so that a
    file claiming a huge array cannot make the page allocate it. Nothing in a NumPy file is run, because the loader refuses object arrays."""
    ext = os.path.splitext(name)[1].lower()
    if ext not in SILCAM_SUFFIXES:
        raise ValueError(f"not a SilCam image ({', '.join(SILCAM_SUFFIXES)}).")
    if ext == '.bmp':
        from PIL import Image
        try:
            image = Image.open(io.BytesIO(data))
            mode, (width, height) = image.mode, image.size
        except Exception:
            raise ValueError("not an image file that can be read.") from None
        if mode != 'RGB':
            raise ValueError(f"only 8-bit colour bitmaps are supported (this one is image mode {mode}).")
        channels = 3
    else:
        from numpy.lib import format as npy
        stream = io.BytesIO(data)
        try:
            version = npy.read_magic(stream)
            if version not in ((1, 0), (2, 0)):
                raise ValueError
            shape, _, dtype = (npy.read_array_header_1_0 if version == (1, 0) else npy.read_array_header_2_0)(stream)
        except Exception:
            raise ValueError("not a SilCam image (its NumPy header cannot be read).") from None
        if dtype != np.dtype('uint8'):
            raise ValueError("only 8-bit SilCam images are supported.")
        want = 3 if ext == '.silc' else 1
        if not (len(shape) == 3 and shape[2] == want) and not (want == 1 and len(shape) == 2):
            raise ValueError("a .silc image must be height x width x 3 and a .bsilc image height x width.")
        height, width, channels = shape[0], shape[1], 3 if ext == '.silc' else 1
        if len(data) - stream.tell() != height * width * channels:
            raise ValueError("the image data is not the length its header gives.")
    if not (16 <= height and 16 <= width and height * width <= MAX_PIXELS):
        raise ValueError(f"the image is {width} x {height} pixels, which is outside what this page reads "
                         f"(at least 16 x 16, at most {MAX_PIXELS // 10 ** 6} million pixels).")
    return width, height


def image_size(data, name, kind='holo'):
    """[width, height] of an image from its header, or None if it cannot be read, so the page can size its estimates to the images chosen."""
    try:
        if kind == 'silcam':
            return list(check_silcam(data, name))
        from PIL import Image
        width, height = Image.open(io.BytesIO(data)).size
        return [int(width), int(height)]
    except Exception:
        return None


def read_silcam(data, name):
    """A SilCam image as PyOPIA's own loader reads it (colour, 0 to 1, float64), after the checks of check_silcam."""
    import tempfile
    from pyopia.instrument import silcam
    check_silcam(data, name)
    with tempfile.NamedTemporaryFile(suffix=os.path.splitext(name)[1].lower(), delete=False) as fh:
        fh.write(data)
    try:
        return silcam.SilCamLoad().load_image(fh.name)
    finally:
        os.remove(fh.name)


class SilcamLoad:
    """PyOPIA's SilCam load step with the same rule for recording times as Load: the file name must give it, in the D<yyyymmddThhmmss>[.fraction]
    form, and a file without one is refused."""
    def __call__(self, data):
        from pyopia.instrument import silcam
        path = data['filename']
        stem = os.path.splitext(os.path.basename(path))[0]
        if not NAME_TIME.match(stem):
            raise ValueError("no recording time found.")
        data['timestamp'] = pd.to_datetime(stem[1:])
        data['imraw'] = silcam.SilCamLoad().load_image(path)
        return data


class Analysis:
    def __init__(self, settings, workdir, context=None, model=None):
        import pyopia.pipeline
        self.s = settings
        self.kind = kind_of(settings)
        self.labels, self.model_hash = [], None
        # this session of the run, for processing.json: when it started, what page and browser ran it, and the libraries it used
        context = context if isinstance(context, dict) else {}
        self.session = {'started_utc': datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
                        'page_version': str(context.get('page_version'))[:80] if context.get('page_version') else None,
                        'browser': str(context.get('browser') or '')[:300] or None, 'environment': environment()}
        self.earlier_sessions = []      # the sessions of a run that was interrupted and taken up again
        self.work = workdir
        for sub in ('in', 'out', 'rois'):
            os.makedirs(os.path.join(workdir, sub), exist_ok=True)
        # PyOPIA writes the particle images to the relative folder 'rois' and records that name in the results file, so the saved
        # folder works with PyOPIA's own tools when unpacked next to the results file. A run works in its own folder.
        os.chdir(workdir)
        with open(os.path.join(workdir, 'metadata.json'), 'w') as fh:
            json.dump(project_metadata(settings), fh)
        if model:                       # a classifier model chosen by the user: checked here, and written for PyOPIA's classifier step to load
            if self.kind != 'silcam':
                raise ValueError("a classifier model is used only with SilCam images.")
            from pyopia_web_classify import Classifier
            checked = Classifier(model_bytes=bytes(model))
            self.labels, self.model_hash = list(checked.class_labels), checked.model_hash
            with open(os.path.join(workdir, 'model.keras'), 'wb') as fh:
                fh.write(bytes(model))
        self.columns = part_columns(self.kind, self.labels)
        self.pipe = pyopia.pipeline.Pipeline(pipeline_settings(settings, workdir, bool(self.labels)))
        self.bg_all = settings['background']['mode'] == 'all'
        # the files that only build the background and give no results: none when it is made from all the files
        self.centred = settings['background']['mode'] == 'centred'
        self.n_bg = 0 if self.bg_all or self.centred or settings['background']['mode'] == 'none' else int(settings['background']['window'])
        STAGE.clear()           # nothing is left over from an earlier run
        self.names = None       # the names of the run's files in order, which the centred background needs from the start
        self.rows = []          # one entry per file
        self.parts = []         # particle tables, one per analysed file
        self.images = {}        # file index -> PNG bytes of the focused image
        self.t0 = time.perf_counter()
        self.prior_seconds = 0.0
        self.n_seen = 0         # files passed in so far, skipped ones included
        self.n_used = 0         # those the pipeline was given: the first n_bg build the background
        self._bgsum, self._bgcount = None, 0
        self.shape = None       # (rows, columns) of the images, read from the first one

    # ---- the centred background ---------------------------------------------------------------------------------------
    def folder(self, i):
        return os.path.join(self.work, 'in', f'{i:06d}')

    def plan(self, names):
        """The names of all the files of the run, in order. The centred background takes each image's neighbours from the whole list, which
        PyOPIA reads from the files in the work folder, so each gets an empty placeholder there (the bytes come later, from `stage`)."""
        self.names = [safe_name(n) for n in names]
        if self.centred:
            for i, n in enumerate(self.names):
                os.makedirs(self.folder(i), exist_ok=True)
                open(os.path.join(self.folder(i), n), 'wb').close()

    def stage(self, i, data):
        """The bytes of file i, for the centred background to read when file i is a neighbour of an image."""
        if self.centred and self.names and 0 <= i < len(self.names):
            STAGE[os.path.join(self.folder(i), self.names[i])] = bytes(data)

    # ---- the background ----------------------------------------------------------------------------------------------
    def bg_add(self, data, name):
        """One image towards the background: summed for a background from all the files, else stacked (resuming a moving average).
        A file that cannot be analysed is left out, as it is later, and False is returned, else True."""
        if problem_with(data, name, self.kind):
            return False
        im = read_silcam(data, name) if self.kind == 'silcam' else read_image(data, name)
        self.shape = im.shape
        if self.bg_all:
            self._bgsum = im if self._bgsum is None else self._bgsum + im
            self._bgcount += 1
        else:
            self.pipe.data.setdefault('bgstack', []).append(im)
        return True

    def bg_done(self):
        if self.bg_all:
            imbg = self._bgsum / max(1, self._bgcount)
            self.pipe.data['bgstack'] = [imbg]
        else:
            imbg = np.mean(self.pipe.data['bgstack'], axis=0)
        self.pipe.data['imbg'] = imbg
        self._bgsum = None

    # ---- resuming -----------------------------------------------------------------------------------------------------
    def restore(self, zip_bytes, state, rows, prior_seconds=0.0):
        """Take up an interrupted run: the files done so far, from the zip and state of a checkpoint."""
        with zipfile.ZipFile(io.BytesIO(zip_bytes)) as z:
            names = set(z.namelist())
            if 'processing.json' in names:
                try:
                    earlier = json.loads(z.read('processing.json')).get('sessions')
                    self.earlier_sessions = earlier if isinstance(earlier, list) else []
                except ValueError:
                    self.earlier_sessions = []
            for n in sorted(names):
                if ROI_ENTRY.fullmatch(n):                      # the particle images of the files done so far
                    with open(os.path.join(self.work, n), 'wb') as fh:
                        fh.write(z.read(n))
            if 'stats-STATS.nc' in names:
                with open(os.path.join(self.work, 'out', 'stats-STATS.nc'), 'wb') as fh:
                    fh.write(z.read('stats-STATS.nc'))
            for r in rows:
                r = dict(r)
                key = image_key(r)
                if r.get('image') and key in names:
                    self.images[r['index']] = z.read(key)
                else:
                    r['image'] = False
                self.rows.append(r)
        part = pd.read_csv(io.BytesIO(state), parse_dates=['timestamp'], float_precision='round_trip') if state else None
        self.parts = [part] if part is not None and len(part) else []
        self.n_seen = len(rows)
        self.n_used = sum(r['status'] != 'skipped' for r in self.rows)
        self.prior_seconds = float(prior_seconds)

    def state_bytes(self):
        return self.part_all().to_csv(index=False, float_format='%.17g').encode()      # 17 digits read back exactly

    # ---- running ------------------------------------------------------------------------------------------------------
    def part_all(self):
        if not self.parts:
            return pd.DataFrame(columns=self.columns + ['_d_px'])
        return pd.concat(self.parts, ignore_index=True)

    def _part(self, st, source):
        """The particle rows of one file, named as the user named the file."""
        pix = self.s['optics']['pixel_um']
        st = st[st['equivalent_diameter'].notna()]
        nan = pd.Series(np.nan, index=st.index)
        columns = {
            'file': source, 'timestamp': st['timestamp'] if 'timestamp' in st else pd.Series(pd.NaT, index=st.index),
            'depth_mm': st['z'] if 'z' in st else nan, 'focus_plane': st['ifocus'] if 'ifocus' in st else nan,
            'equivalent_diameter_um': st['equivalent_diameter'] * pix, 'major_axis_um': st['major_axis_length'] * pix,
            'minor_axis_um': st['minor_axis_length'] * pix, 'feret_max_um': st['feret_diameter_max'] * pix,
            'area_equivalent_diameter_um': st['equivalent_diameter_area'] * pix,
            'x_px': (st['minc'] + st['maxc']) / 2 if 'minc' in st else nan, 'y_px': (st['minr'] + st['maxr']) / 2 if 'minr' in st else nan,
            '_d_px': st['equivalent_diameter'].values}
        if self.labels:             # what the classifier made of each particle: the likeliest class and the probability of each
            probs = pd.DataFrame({label: st.get(f'probability_{label}', nan) for label in self.labels}).astype(float)
            columns['predicted_class'] = probs.idxmax(axis=1).where(probs.notna().any(axis=1), '').values
            for label in self.labels:
                columns[f'probability_{label}'] = probs[label].values
        table = pd.DataFrame(columns).reset_index(drop=True)
        return table[self.columns + ['_d_px']] if self.kind == 'silcam' else table

    def run_file(self, name, data, source=None):
        """Run one image. `name` is the name to give the file in the work folder, `data` its bytes and `source` the file's own name,
        which the results use. A file that cannot be analysed is skipped. Returns a small dict for the page."""
        source = source or name
        reason = problem_with(data, name, self.kind)
        return self.skip(source, reason) if reason else self._analyse(name, data, source)

    def skip(self, source, reason):
        """Record a file that cannot be analysed, with the reason, and carry on."""
        row = {'index': self.n_seen, 'name': source, 'status': 'skipped', 'reason': reason, 'particles': 0, 'seconds': 0.0}
        self.n_seen += 1
        self.rows.append(row)
        return row

    def _analyse(self, name, data, source):
        t = time.perf_counter()
        i = self.n_seen
        if self.centred:
            if not self.names or i >= len(self.names) or self.names[i] != safe_name(name):
                raise ValueError('the centred background needs the list of files (Analysis.plan) before the files are run.')
            path = os.path.join(self.folder(i), self.names[i])
        else:
            path = os.path.join(self.work, 'in', safe_name(name))
        with open(path, 'wb') as fh:
            fh.write(data)
        self.n_seen += 1
        building = self.n_used < self.n_bg
        self.n_used += 1
        row = {'index': i, 'name': source, 'status': 'background' if building else 'processed', 'reason': '', 'particles': 0}
        try:
            self.pipe.run(path)
            if 'imraw' in self.pipe.data:
                self.shape = self.pipe.data['imraw'].shape
            if not building:
                st = self.pipe.data.get('stats')
                n = 0 if st is None else int(st['equivalent_diameter'].notna().sum())
                row['particles'] = n
                if st is not None and n:
                    self.parts.append(self._part(st, source))
                if self.s['output']['focused_images'] and 'im_focussed' in self.pipe.data:
                    from PIL import Image
                    img = (np.clip(self.pipe.data['im_focussed'], 0, 1) * 255).astype(np.uint8)
                    buf = io.BytesIO()
                    Image.fromarray(img).save(buf, 'PNG', optimize=False)
                    self.images[i] = buf.getvalue()
                    row['image'] = True
        finally:
            if self.centred:                  # the placeholder stays, empty: PyOPIA's list of files is what is in the folder
                open(path, 'wb').close()
            else:
                os.remove(path)
        row['seconds'] = round(time.perf_counter() - t, 3)
        self.rows.append(row)
        if i % 10 == 9:
            gc.collect()
        return row

    def image(self, i, enhance=False):
        """The focused image of file i as PNG bytes, with its contrast stretched the way a montage's is when `enhance` is set."""
        png = self.images.get(i)
        if png is None or not enhance:
            return png
        import pyopia.statistics as ps
        from PIL import Image
        im = np.asarray(Image.open(io.BytesIO(png)), dtype=np.float64) / 255
        if im.size and np.ptp(im) > 0:
            im = ps.explode_contrast(im)
        out = io.BytesIO()
        Image.fromarray((np.clip(im, 0, 1) * 255 + 0.5).astype(np.uint8)).save(out, 'PNG')
        return out.getvalue()

    def finish(self):
        """Summary numbers and the output files: returns (summary dict, {filename: bytes}). Safe to call part-way."""
        import pyopia.statistics as ps
        s = self.s
        pix = s['optics']['pixel_um']
        path_length = s['optics']['path_length_mm'] if self.kind == 'silcam' else s['depth']['max_z'] - s['depth']['min_z']
        processed = [r for r in self.rows if r['status'] == 'processed']
        files = {}

        full = self.part_all()
        part = full[self.columns]
        files['particles.csv'] = part.assign(file=part['file'].map(csv_safe)).round(4).to_csv(index=False).encode()

        # size distribution on PyOPIA's size classes
        dias, limits = ps.get_size_bins()
        n_images = max(1, len(processed))
        rows, cols = (self.shape or (0, 0))[:2]
        volume_l = ps.get_sample_volume(pix, path_length, imx=rows, imy=cols) * n_images
        if len(full):
            st = pd.DataFrame({'equivalent_diameter': full['_d_px'].astype(float)})
            _, counts = ps.nd_from_stats(st, pix)
            per_um_l = ps.nd_rescale(dias, counts, volume_l)
            vd = ps.vd_from_nd(counts, dias)
        else:
            counts, per_um_l, vd = np.zeros(len(dias)), np.zeros(len(dias)), np.zeros(len(dias))
        dist = pd.DataFrame({'size_class_mid_um': dias, 'lower_um': limits[:-1], 'upper_um': limits[1:], 'count': counts.astype(int),
                             'number_per_um_per_litre': per_um_l, 'volume_ul_in_sample': vd})
        files['size_distribution.csv'] = dist.to_csv(index=False, float_format='%.6g').encode()
        d50 = float(ps.d50_from_vd(vd, dias)) if len(full) and np.nansum(vd) > 0 else None
        total_particles = int(len(part))
        summary = {
            'files': len(self.rows), 'used_for_background': sum(r['status'] == 'background' for r in self.rows), 'processed': len(processed),
            'skipped': sum(r['status'] == 'skipped' for r in self.rows),
            'background': 'all the selected files' if self.bg_all else s['background']['mode'],
            'particles': total_particles, 'per_image': round(total_particles / n_images, 2) if processed else 0,
            'median_volume_diameter_um': None if d50 is None else round(d50, 1),
            'sample_volume_litres_per_image': ps.get_sample_volume(pix, path_length, imx=rows, imy=cols),
            'image_shape': [int(rows), int(cols)],
            'total_seconds': round(self.prior_seconds + time.perf_counter() - self.t0, 2),
            'size_classes': {'mid_um': [round(float(x), 2) for x in dias], 'edges_um': [round(float(x), 4) for x in limits], 'count': [int(c) for c in counts],
                             'per_um_per_litre': [float(x) if np.isfinite(x) else 0.0 for x in per_um_l]},
            'files_table': [{**{k: r[k] for k in TABLE_KEYS}, 'image': bool(r.get('image'))} for r in self.rows],
            'versions': versions(),
        }
        if self.labels:
            summary['class_counts'] = {label: int((part['predicted_class'] == label).sum()) for label in self.labels}
        nc = os.path.join(self.work, 'out', 'stats-STATS.nc')
        if os.path.exists(nc):
            files['stats-STATS.nc'] = open(nc, 'rb').read()
        table = pd.DataFrame([{'index': r['index'] + 1, 'file': csv_safe(r['name']), 'status': r['status'], 'reason': csv_safe(r['reason']),
                               'particles': r['particles'], 'seconds': r['seconds']} for r in self.rows],
                             columns=['index', 'file', 'status', 'reason', 'particles', 'seconds'])
        files['files.csv'] = table.to_csv(index=False).encode()           # every file in order, so each can be traced to its result
        roi_dir = os.path.join(self.work, 'rois')
        for name in sorted(os.listdir(roi_dir)) if os.path.isdir(roi_dir) else []:
            if ROI_ENTRY.fullmatch('rois/' + name):
                with open(os.path.join(roi_dir, name), 'rb') as fh:
                    files['rois/' + name] = fh.read()
        files['settings.json'] = json.dumps(self.s, indent=1).encode()
        # how the numbers were made: the pipeline as PyOPIA was given it, and each session's software (more than one when a run was resumed)
        files['processing.json'] = json.dumps({
            'format': 1,
            'pyopia_pipeline': pipeline_settings(self.s, '<work>', bool(self.labels)),
            'classifier': {'sha256': self.model_hash, 'classes': self.labels} if self.labels else None,
            'background': summary['background'],
            'sessions': self.earlier_sessions + [self.session],
        }, indent=1).encode()
        files['summary.json'] = json.dumps({k: v for k, v in summary.items() if k not in ('size_classes', 'files_table')}, indent=1).encode()
        for i, png in self.images.items():
            files[image_key(self.rows[i])] = png
        return summary, files

    def montage(self, size=1024, count=500, enhance=True, layout='square', rel_scale=1.0):
        """A montage of the particles found so far, as PNG bytes and a dict about it, or None when there are none.
        'square' is PyOPIA's montage of about `count` particles spread over a square canvas. 'circular' is its scaled montage, which tries every
        particle, largest first, inside a circle whose area is `rel_scale` of the canvas (set it in proportion to the amount of data to compare
        montages fairly). Placement is random but seeded, so the same results give the same montage."""
        import pyopia.io
        import pyopia.statistics as ps
        from PIL import Image, ImageDraw
        size, count = int(min(max(size, 256), 2048)), int(min(max(count, 1), 10000))
        rel_scale = float(min(max(rel_scale, 0.05), 1.0))
        nc = os.path.join(self.work, 'out', 'stats-STATS.nc')
        if not os.path.exists(nc):
            return None
        stats = pyopia.io.load_stats_as_dataframe(nc)
        stats = stats[(stats['export_name'] != 'not_exported') & stats['major_axis_length'].notna()]
        pix, roi_dir = float(self.s['optics']['pixel_um']), os.path.join(self.work, 'rois')
        if not len(stats) or not any(n.endswith('.h5') for n in os.listdir(roi_dir)):       # a save from before the particle images were kept has none
            return None
        colour = ps.roi_from_export_name(stats['export_name'].iloc[0], roi_dir).ndim == 3
        square = layout != 'circular' and colour            # PyOPIA's square montage needs colour channels, which its focused images carry
        np.random.seed(1)
        if square:
            image = ps.make_montage(stats, pix, roi_dir, auto_scaler=count, msize=size, eyecandy=bool(enhance))
        else:
            image = ps.make_montage_scaled(stats, pix, roi_dir, msize=size, rel_scale=rel_scale, eyecandy=bool(enhance))
        picture = Image.fromarray((np.clip(image, 0, 1) * 255 + 0.5).astype(np.uint8))
        # a scale bar: the longest of the round lengths that takes up less than a third of the width
        length_um = max([v for v in (10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000) if v / pix <= size / 3] or [10])
        bar = int(round(length_um / pix))
        draw = ImageDraw.Draw(picture)
        black = 0 if picture.mode == 'L' else (0, 0, 0)
        y = size - 14
        draw.rectangle([12, y, 12 + bar, y + 3], fill=black)
        draw.text((12, y - 14), f"{length_um // 1000} mm" if length_um >= 1000 else f"{length_um} um", fill=black)
        buf = io.BytesIO()
        picture.save(buf, 'PNG')
        tried = int(min(count, len(stats))) if square else int(len(stats))          # a circular montage tries every particle
        return buf.getvalue(), {'size': size, 'attempted': tried, 'available': int(len(stats)), 'rel_scale': rel_scale,
                                'scale_um': length_um, 'scale_px': bar, 'layout': 'square' if square else 'circular'}

    @staticmethod
    def zip_bytes(files):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as z:
            for name, data in files.items():
                z.writestr(name, data)
        return buf.getvalue()
