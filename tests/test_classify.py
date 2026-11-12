# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
"""The classifier model file is chosen by the user, so it is read as data, only if it has the layers and sizes this module computes, and its
results are checked against Keras. Most tests build a small model file; one uses the default model, when tests have been prepared with it."""
import base64
import io
import json
import os
import pathlib
import sys
import zipfile

import h5py
import numpy as np
import pytest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / 'pysrc'))
import pyopia_web_classify as pc  # noqa: E402

HERE = pathlib.Path(__file__).resolve().parent


def layer(kind, **config):
    return {'class_name': kind, 'config': config}


def small_config(size=16, classes='a.b.c', over=None):
    layers = [
        layer('InputLayer', batch_shape=[1, size, size, 3]),
        layer('Resizing', height=size, width=size, interpolation='bilinear', crop_to_aspect_ratio=False, pad_to_aspect_ratio=True, fill_value=0.0,
              antialias=False),
        layer('Rescaling', scale=1 / 255, offset=0.0),
        layer('Conv2D', name='conv2d', filters=4, kernel_size=[3, 3], strides=[1, 1], padding='same', activation='relu'),
        layer('MaxPooling2D', pool_size=[2, 2], strides=[2, 2], padding='valid'),
        layer('Conv2D', name='conv2d_1', filters=5, kernel_size=[3, 3], strides=[1, 1], padding='same', activation='relu'),
        layer('GlobalMaxPooling2D'),
        layer('Dense', name='dense', units=6, activation='relu'),
        layer('Dropout', rate=0.5),
        layer('Dense', name=classes, units=len(classes.split('.')), activation='linear'),
    ]
    for index, change in (over or {}).items():
        layers[index]['config'].update(change)
    return {'class_name': 'Sequential', 'config': {'layers': layers}}


def small_weights(seed=0, classes=3):
    rng = np.random.default_rng(seed)
    shapes = {'conv2d': ((3, 3, 3, 4), (4,)), 'conv2d_1': ((3, 3, 4, 5), (5,)), 'dense': ((5, 6), (6,)), 'dense_1': ((6, classes), (classes,))}
    return {name: (rng.normal(0, 0.5, k).astype(np.float32), rng.normal(0, 0.1, b).astype(np.float32)) for name, (k, b) in shapes.items()}


def model_file(config=None, weights=None, extra=None):
    config = config or small_config()
    weights = weights or small_weights()
    h5 = io.BytesIO()
    with h5py.File(h5, 'w') as f:
        for name, (kernel, bias) in weights.items():
            f[f'layers/{name}/vars/0'], f[f'layers/{name}/vars/1'] = kernel, bias
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w') as z:
        z.writestr('config.json', json.dumps(config))
        z.writestr('model.weights.h5', h5.getvalue())
        for name, data in (extra or {}).items():
            z.writestr(name, data)
    return buf.getvalue()


def naive_forward(weights, x):
    """The network of small_config written out with plain loops, as an independent check on the vectorised version."""
    def conv(img, kernel, bias):
        h, w, c = img.shape
        pad = np.pad(img, ((1, 1), (1, 1), (0, 0)))
        out = np.zeros((h, w, kernel.shape[3]), np.float64)
        for i in range(h):
            for j in range(w):
                for o in range(kernel.shape[3]):
                    out[i, j, o] = max(0.0, float((pad[i:i + 3, j:j + 3, :] * kernel[:, :, :, o]).sum() + bias[o]))
        return out
    img = x.astype(np.float64) / 255
    img = conv(img, *weights['conv2d'])
    h, w, c = img.shape
    pooled = [[img[2 * i:2 * i + 2, 2 * j:2 * j + 2, k].max() for k in range(c)] for i in range(h // 2) for j in range(w // 2)]
    img = np.array(pooled).reshape(h // 2, w // 2, c)
    img = conv(img, *weights['conv2d_1'])
    v = img.max(axis=(0, 1))
    v = np.maximum(v @ weights['dense'][0] + weights['dense'][1], 0)
    z = v @ weights['dense_1'][0] + weights['dense_1'][1]
    e = np.exp(z - z.max())
    return e / e.sum()


def test_a_small_model_is_read_and_gives_what_a_plain_loop_gives():
    weights = small_weights(3)
    cl = pc.Classifier(model_bytes=model_file(weights=weights))
    assert cl.class_labels == ['a', 'b', 'c'] and cl.size == 16 and len(cl.model_hash) == 64
    rng = np.random.default_rng(9)
    batch = rng.uniform(0, 255, (3, 16, 16, 3)).astype(np.float32)
    got = cl.predict(batch)
    assert got.shape == (3, 3) and np.allclose(got.sum(axis=1), 1, atol=1e-6)
    for k in range(3):
        assert np.allclose(got[k], naive_forward(weights, batch[k]), atol=1e-5)


def test_the_hash_is_that_of_the_file_and_a_path_works_too(tmp_path):
    data = model_file()
    path = tmp_path / 'm.keras'
    path.write_bytes(data)
    import hashlib
    assert pc.Classifier(model_path=str(path)).model_hash == hashlib.sha256(data).hexdigest()
    assert pc.Classifier(model_bytes=data)() is not None


@pytest.mark.parametrize('what, data, why', [
    ('not a zip', b'not a zip file at all', 'not a zip'),
    ('no weights', None, 'missing'),
    ('too large', b'x' * (pc.MAX_FILE_BYTES + 1), 'larger'),
])
def test_files_that_are_not_models_are_refused(what, data, why):
    if what == 'no weights':
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, 'w') as z:
            z.writestr('config.json', json.dumps(small_config()))
        data = buf.getvalue()
    with pytest.raises(pc.ModelError, match=why):
        pc.Classifier(model_bytes=data)


@pytest.mark.parametrize('change, why', [
    ({3: {'activation': 'sigmoid'}}, 'relu'),
    ({3: {'strides': [2, 2]}}, 'stride 1'),
    ({3: {'padding': 'valid'}}, "'same'"),
    ({3: {'kernel_size': [2, 2]}}, 'kernels'),
    ({3: {'filters': 100000}}, 'filters'),
    ({1: {'interpolation': 'nearest'}}, 'bilinear'),
    ({1: {'pad_to_aspect_ratio': False}}, 'pads'),
    ({1: {'height': 100000, 'width': 100000}}, 'image size'),
    ({1: {'fill_value': 1.0}}, 'zero padding'),
    ({2: {'scale': 0.5}}, 'rescaling'),
    ({4: {'pool_size': [3, 3]}}, '2 by 2'),
    ({7: {'activation': 'tanh'}}, 'relu or linear'),
    ({0: {'batch_shape': [1, 16, 16, 1]}}, 'three channels'),
])
def test_settings_the_module_does_not_compute_are_refused(change, why):
    with pytest.raises(pc.ModelError, match=why):
        pc.Classifier(model_bytes=model_file(config=small_config(over=change)))


def test_other_layers_and_shapes_are_refused():
    config = small_config()
    config['config']['layers'].insert(5, layer('Lambda', function='anything'))
    with pytest.raises(pc.ModelError, match='not supported'):
        pc.Classifier(model_bytes=model_file(config=config))
    config = small_config()
    config['class_name'] = 'Functional'
    with pytest.raises(pc.ModelError, match='sequential'):
        pc.Classifier(model_bytes=model_file(config=config))
    two = small_config(over={9: {'units': 2}})                                         # two outputs, but a last layer named for three classes
    with pytest.raises(pc.ModelError, match='class names'):
        pc.Classifier(model_bytes=model_file(config=two, weights=small_weights(classes=2)))
    config = small_config()
    del config['config']['layers'][6]                                                  # no global pooling
    with pytest.raises(pc.ModelError):
        pc.Classifier(model_bytes=model_file(config=config))


@pytest.mark.parametrize('names', ['=cmd.b.c', 'a.a.c', 'a..c', 'a.b,x.c', 'a.' + 'x' * 41 + '.c'])
def test_class_names_must_be_distinct_plain_words(names):
    with pytest.raises(pc.ModelError, match='plain words'):
        pc.Classifier(model_bytes=model_file(config=small_config(classes=names)))


def test_weights_of_the_wrong_size_or_kind_are_refused():
    bad = small_weights()
    bad['conv2d'] = (bad['conv2d'][0][:, :, :, :3], bad['conv2d'][1][:3])
    with pytest.raises(pc.ModelError, match='size'):
        pc.Classifier(model_bytes=model_file(weights=bad))
    nan = small_weights()
    nan['dense'][0][0, 0] = np.nan
    with pytest.raises(pc.ModelError, match='finite'):
        pc.Classifier(model_bytes=model_file(weights=nan))
    ints = {k: (v[0].astype(np.int32), v[1].astype(np.int32)) for k, v in small_weights().items()}
    with pytest.raises(pc.ModelError, match='numbers'):
        pc.Classifier(model_bytes=model_file(weights=ints))
    missing = small_weights()
    del missing['dense_1']
    with pytest.raises(pc.ModelError, match='missing'):
        pc.Classifier(model_bytes=model_file(weights=missing))


def test_a_damaged_model_file_is_refused_not_crashed_on():
    data = bytearray(model_file())
    for k in range(40, len(data), 97):                  # flip bytes through the zip, its configuration and its weights
        data[k] ^= 0xFF
    with pytest.raises(pc.ModelError):
        pc.Classifier(model_bytes=bytes(data))


def test_a_particle_image_is_fitted_inside_the_square_and_padded_with_zeros():
    cl = pc.Classifier(model_bytes=model_file())
    wide = np.random.default_rng(1).random((4, 40, 3))
    x = cl.preprocess(wide)
    assert x.shape == (16, 16, 3) and x.dtype == np.float32
    assert (x[:5] == 0).all() and (x[-5:] == 0).all() and x.max() > 100          # a wide image sits in the middle, with bands of zeros above and below
    flat = cl.preprocess(np.full((9, 9, 3), 0.7))
    assert (flat == 0).all()                                                    # an image of one value has no contrast to stretch
    with pytest.raises(pc.ModelError, match='three colour channels'):
        cl.preprocess(np.zeros((5, 5)))
    assert cl.proc_predict(wide).shape == (3,) and abs(cl.proc_predict(wide).sum() - 1) < 1e-6


def test_the_default_model_gives_what_keras_gave():
    model = os.environ.get('TESTDATA') and pathlib.Path(os.environ['TESTDATA']) / 'silcam' / 'classifier.keras'
    if not model or not model.exists():
        pytest.skip("run tools/prepare_test_data.py and set TESTDATA to use the default classifier model")
    fx = json.loads((HERE / 'fixtures' / 'classifier_reference.json').read_text())
    cl = pc.Classifier(model_path=str(model))
    assert cl.model_hash == fx['model_sha256'] and cl.class_labels == fx['class_labels']
    for item in fx['items']:
        roi = np.frombuffer(base64.b64decode(item['uint8_base64']), np.uint8).reshape(item['shape']) / 255
        assert np.abs(cl.proc_predict(roi) - np.array(item['keras_probabilities'])).max() < 1e-5
