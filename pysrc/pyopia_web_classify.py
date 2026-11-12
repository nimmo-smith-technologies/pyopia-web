# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
"""A particle classifier that runs a PyOPIA classifier model file with NumPy alone.

The model is a small convolutional network saved by Keras as a .keras file, which is a zip holding config.json and model.weights.h5.
Keras itself is never used and nothing in the file is run: the file is read as data, its layers are checked against the short list
this module can compute, and its weights are read by name and checked against the sizes the layers need. A file with any other layer,
setting or weight is refused. The preparation of each particle image follows pyopia.classify.Classify, and the results were checked
against it (see tests/test_classify.py)."""
import hashlib
import io
import json
import re
import zipfile

import numpy as np

# limits, because the model file is chosen by the user
MAX_FILE_BYTES = 64 * 1024 * 1024
MAX_CONFIG_BYTES = 1024 * 1024
MAX_WEIGHT_VALUES = 8_000_000
MAX_LAYERS = 64
MAX_INPUT_SIDE = 512
MAX_CLASSES = 256


class ModelError(ValueError):
    """The model file cannot be used, with the reason in words."""


def _need(condition, why):
    if not condition:
        raise ModelError(why)


def _resize_axis(x, axis, out):
    """Bilinear resize of one axis with half-pixel centres and no smoothing, as tf.image.resize does."""
    n = x.shape[axis]
    if n == out:
        return x
    pos = np.clip((np.arange(out, dtype=np.float32) + np.float32(0.5)) * np.float32(n / out) - np.float32(0.5), 0, n - 1).astype(np.float32)
    lo = np.floor(pos).astype(int)
    hi = np.minimum(lo + 1, n - 1)
    frac = (pos - lo).astype(np.float32)
    shape = [1] * x.ndim
    shape[axis] = out
    a, b = np.take(x, lo, axis=axis), np.take(x, hi, axis=axis)
    return a + (b - a) * frac.reshape(shape)


def _conv_same(x, kernel, bias):
    n, h, w, _ = x.shape
    k = kernel.shape[0]
    pad = (k - 1) // 2
    p = np.pad(x, ((0, 0), (pad, k - 1 - pad), (pad, k - 1 - pad), (0, 0)))
    cols = np.concatenate([p[:, i:i + h, j:j + w, :] for i in range(k) for j in range(k)], axis=3).reshape(n * h * w, -1)
    return (cols @ kernel.reshape(-1, kernel.shape[3]) + bias).reshape(n, h, w, -1)


class Classifier:
    """pyopia.classify.Classify's interface (class_labels, model_hash, proc_predict) over a model file given as bytes."""

    def __init__(self, model_bytes=None, model_path=None):
        if model_bytes is None:
            _need(model_path, "no model file was given.")
            with open(model_path, 'rb') as fh:
                model_bytes = fh.read(MAX_FILE_BYTES + 1)
        _need(len(model_bytes) <= MAX_FILE_BYTES, "the model file is larger than this page reads.")
        self.model_hash = hashlib.sha256(model_bytes).hexdigest()
        try:
            self._ops, self.class_labels, self.size = self._read(model_bytes)
        except ModelError:
            raise
        except Exception:                                     # anything else that goes wrong reading an unexpected file
            raise ModelError("the model file cannot be read.") from None

    def __call__(self):
        return self

    # ---- reading the file ---------------------------------------------------------------------------------------------------
    @staticmethod
    def _read(model_bytes):
        import h5py
        try:
            zf = zipfile.ZipFile(io.BytesIO(model_bytes))
        except zipfile.BadZipFile:
            raise ModelError("not a .keras model file (it is not a zip file).") from None
        names = {i.filename: i for i in zf.infolist()}
        _need('config.json' in names and 'model.weights.h5' in names, "not a .keras model file (config.json or model.weights.h5 is missing).")
        _need(names['config.json'].file_size <= MAX_CONFIG_BYTES, "the model's configuration is too large.")
        _need(names['model.weights.h5'].file_size <= MAX_FILE_BYTES, "the model's weights are too large.")
        try:
            config = json.loads(zf.read('config.json'))
            layers = config['config']['layers']
        except Exception:                                  # a damaged zip, text that is not JSON, or a configuration of another shape
            raise ModelError("the model's configuration cannot be read.") from None
        _need(config.get('class_name') == 'Sequential' and isinstance(layers, list) and 0 < len(layers) <= MAX_LAYERS,
              "only sequential models are supported.")
        try:
            weights = h5py.File(io.BytesIO(zf.read('model.weights.h5')), 'r')
        except Exception:
            raise ModelError("the model's weights cannot be read.") from None
        ops, channels, size, total, seen_resize = [], 3, None, 0, False
        counts = {'Conv2D': 0, 'Dense': 0}         # Keras stores a layer's weights under its class name and its order among layers of that class
        for layer in layers:
            kind, cfg = layer.get('class_name'), layer.get('config', {})
            if kind == 'InputLayer':
                shape = cfg.get('batch_shape') or cfg.get('batch_input_shape')
                _need(isinstance(shape, list) and len(shape) == 4 and shape[3] == 3, "the model must take colour images of three channels.")
            elif kind == 'Resizing':
                _need(not seen_resize and not ops, "the resizing layer must come first.")
                _need(cfg.get('interpolation') == 'bilinear' and not cfg.get('crop_to_aspect_ratio') and not cfg.get('antialias'),
                      "only bilinear resizing without cropping or smoothing is supported.")
                _need(cfg.get('fill_value', 0.0) == 0.0, "only zero padding is supported.")
                h, w = cfg.get('height'), cfg.get('width')
                _need(isinstance(h, int) and h == w and 8 <= h <= MAX_INPUT_SIDE, "the model's image size is not supported.")
                size, seen_resize = h, True
                _need(bool(cfg.get('pad_to_aspect_ratio')), "only a resizing layer that pads to the aspect ratio is supported.")
            elif kind == 'Rescaling':
                _need(abs(cfg.get('scale', 1) - 1 / 255) < 1e-9 and cfg.get('offset', 0) == 0, "only a rescaling of 1/255 is supported.")
                ops.append(('rescale',))
            elif kind == 'Conv2D':
                k = cfg.get('kernel_size')
                _need(isinstance(k, list) and len(k) == 2 and k[0] == k[1] and k[0] in (1, 3, 5), "only square 1, 3 or 5 pixel kernels are supported.")
                _need(cfg.get('strides') in ([1, 1], (1, 1)) and cfg.get('padding') == 'same' and cfg.get('groups', 1) == 1
                      and cfg.get('dilation_rate', [1, 1]) in ([1, 1], (1, 1)) and cfg.get('activation') in ('relu', 'linear'),
                      "only stride 1, 'same' padding and relu or no activation are supported.")
                filters = cfg.get('filters')
                _need(isinstance(filters, int) and 0 < filters <= 512, "the number of filters is not supported.")
                kernel, bias = Classifier._weights(weights, Classifier._group('conv2d', counts, 'Conv2D'), (k[0], k[0], channels, filters), (filters,))
                total += kernel.size + bias.size
                ops.append(('conv', kernel, bias, cfg['activation'] == 'relu'))
                channels = filters
            elif kind == 'MaxPooling2D':
                _need(cfg.get('pool_size') in ([2, 2], (2, 2)) and cfg.get('strides') in ([2, 2], (2, 2), None) and cfg.get('padding') == 'valid',
                      "only 2 by 2 pooling is supported.")
                ops.append(('pool',))
            elif kind == 'GlobalMaxPooling2D':
                ops.append(('gmax',))
            elif kind == 'Dropout':
                continue
            elif kind == 'Dense':
                units = cfg.get('units')
                _need(isinstance(units, int) and 0 < units <= 4096 and cfg.get('activation') in ('relu', 'linear'),
                      "only relu or linear dense layers are supported.")
                kernel, bias = Classifier._weights(weights, Classifier._group('dense', counts, 'Dense'), (channels, units), (units,))
                total += kernel.size + bias.size
                ops.append(('dense', kernel, bias, cfg['activation'] == 'relu'))
                channels = units
                last_name, last_units = cfg.get('name'), units
            else:
                raise ModelError(f"the layer type {str(kind)[:40]!r} is not supported.")
            _need(total <= MAX_WEIGHT_VALUES, "the model has more weights than this page reads.")
        _need(size is not None and ops and ops[-1][0] == 'dense' and not ops[-1][3], "the model must end in a linear dense layer, as a classifier's does.")
        _need('gmax' in [o[0] for o in ops], "the model must pool over the whole image before its dense layers.")
        labels = last_name.split('.')
        _need(len(labels) == last_units and last_units <= MAX_CLASSES, "the class names cannot be read from the last layer's name.")
        # the names become table columns and cell values, so they are kept to plain words (a spreadsheet would run a cell starting with = as a formula)
        _need(all(re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_ -]{0,39}', label) for label in labels) and len(set(labels)) == len(labels),
              "the class names must be distinct plain words (letters, digits, space, _ and -).")
        return ops, labels, size

    @staticmethod
    def _group(base, counts, kind):
        n = counts[kind]
        counts[kind] += 1
        return base if n == 0 else f'{base}_{n}'

    @staticmethod
    def _weights(weights, name, kernel_shape, bias_shape):
        try:
            kernel, bias = weights[f'layers/{name}/vars/0'], weights[f'layers/{name}/vars/1']
        except KeyError:
            raise ModelError(f"the weights of layer {name[:40]!r} are missing.") from None
        _need(isinstance(kernel, h5py_dataset()) and isinstance(bias, h5py_dataset()), f"the weights of layer {name[:40]!r} are not arrays.")
        _need(tuple(kernel.shape) == tuple(kernel_shape) and tuple(bias.shape) == tuple(bias_shape),
              f"the weights of layer {name[:40]!r} are not the size its settings need.")
        _need(kernel.dtype.kind == 'f' and bias.dtype.kind == 'f', f"the weights of layer {name[:40]!r} are not numbers.")
        k, b = kernel[()].astype(np.float32), bias[()].astype(np.float32)
        _need(np.isfinite(k).all() and np.isfinite(b).all(), f"the weights of layer {name[:40]!r} are not finite.")
        return k, b

    # ---- using it -----------------------------------------------------------------------------------------------------------
    def preprocess(self, roi):
        """A particle image (height x width x 3, 0 to 1) as the network takes it: contrast stretched to its own range, scaled to 0 to 255, fitted
        inside the square keeping its proportions, and padded with zeros to the network's size."""
        _need(roi.ndim == 3 and roi.shape[2] == 3 and roi.shape[0] > 0 and roi.shape[1] > 0, "a particle image must have three colour channels.")
        im = roi.astype(np.float64)
        lo, hi = im.min(), im.max()
        im = (im - lo) / (hi - lo) if hi > lo else np.zeros_like(im)
        x = (im * 255).astype(np.float32)
        size = self.size
        h, w = x.shape[:2]
        scale = np.float32(min(size / h, size / w))
        nh, nw = max(int(np.rint(scale * np.float32(h))), 1), max(int(np.rint(scale * np.float32(w))), 1)
        x = _resize_axis(_resize_axis(x, 0, nh), 1, nw)
        ph, pw = max(nh, nw), max(nw, nh)
        hs, ws = int((ph - nh) / 2), int((pw - nw) / 2)
        if hs > 0:
            x = np.concatenate([np.zeros((hs, x.shape[1], 3), np.float32), x, np.zeros((hs, x.shape[1], 3), np.float32)], axis=0)
        if ws > 0:
            x = np.concatenate([np.zeros((x.shape[0], ws, 3), np.float32), x, np.zeros((x.shape[0], ws, 3), np.float32)], axis=1)
        return _resize_axis(_resize_axis(x, 0, size), 1, size)

    def predict(self, batch):
        """Class probabilities for a batch of preprocessed images (n x size x size x 3, 0 to 255)."""
        x = batch.astype(np.float32)
        for op in self._ops:
            if op[0] == 'rescale':
                x = x / np.float32(255)
            elif op[0] == 'conv':
                x = _conv_same(x, op[1], op[2])
                if op[3]:
                    x = np.maximum(x, 0)
            elif op[0] == 'pool':
                n, h, w, c = x.shape
                x = x[:, :h - h % 2, :w - w % 2, :].reshape(n, h // 2, 2, w // 2, 2, c).max(axis=(2, 4))
            elif op[0] == 'gmax':
                x = x.max(axis=(1, 2))
            else:
                x = x @ op[1] + op[2]
                if op[3]:
                    x = np.maximum(x, 0)
        x = np.exp(x - x.max(axis=1, keepdims=True))
        return x / x.sum(axis=1, keepdims=True)

    def proc_predict(self, roi):
        """The probabilities of one particle image belonging to each class, in class_labels order."""
        return self.predict(self.preprocess(roi)[None])[0]


def h5py_dataset():
    import h5py
    return h5py.Dataset
