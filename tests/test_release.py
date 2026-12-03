# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
"""tools/package_release.py: the checks before a release and the zip it writes."""
import hashlib
import json
import pathlib
import sys
import zipfile

import pytest

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tools'))
import package_release  # noqa: E402

PINS = json.loads((ROOT / 'tools' / 'bundle.json').read_text())


def version_json(version='1.2.3', **changes):
    engine = PINS['engine']
    info = {'pyopia_web': version, 'pyodide': PINS['pyodide']['version'], 'pyopia': engine['version'],
            'pyopia_distribution': engine['distribution'], 'pyopia_wheel_sha256': engine['sha256'],
            'packages': {n: p['version'] for n, p in PINS['wheels'].items()}}
    return {**info, **changes}


@pytest.fixture
def dist(tmp_path):
    d = tmp_path / 'dist'
    (d / 'pyodide').mkdir(parents=True)
    (d / 'index.html').write_text('<html></html>')
    (d / 'pyodide' / 'a.js').write_text('x')
    (d / 'version.json').write_text(json.dumps(version_json()))
    return d


def test_a_good_build_gives_a_zip_with_the_site_and_licences_at_its_root(dist, tmp_path):
    target, problems = package_release.pack(str(dist), str(tmp_path / 'out'), '1.2.3')
    assert problems == [] and target.endswith('pyopia-web-1.2.3.zip')
    with zipfile.ZipFile(target) as z:
        assert z.namelist() == ['LICENSE', 'THIRD_PARTY_LICENSES.md', 'index.html', 'pyodide/a.js', 'version.json']
        assert z.read('LICENSE') == (ROOT / 'LICENSE').read_bytes()
    line = (tmp_path / 'out' / 'SHA256SUMS').read_text()
    assert line == f"{hashlib.sha256(pathlib.Path(target).read_bytes()).hexdigest()}  pyopia-web-1.2.3.zip\n"


def test_the_same_build_gives_the_same_bytes(dist, tmp_path):
    a, _ = package_release.pack(str(dist), str(tmp_path / 'a'), '1.2.3')
    b, _ = package_release.pack(str(dist), str(tmp_path / 'b'), '1.2.3')
    assert pathlib.Path(a).read_bytes() == pathlib.Path(b).read_bytes()


@pytest.mark.parametrize('bad', ['v1.2.3', '1.2', '1.2.3-rc1', ''])
def test_only_x_y_z_is_a_release_version(dist, tmp_path, bad):
    target, problems = package_release.pack(str(dist), str(tmp_path / 'out'), bad)
    assert target is None and 'not X.Y.Z' in problems[0]


@pytest.mark.parametrize('change', [{'pyopia_web': '9.9.9'}, {'pyodide': '1.0'}, {'pyopia': '2.19.0'}, {'pyopia_distribution': 'pyopia'},
                                    {'pyopia_wheel_sha256': '0' * 64}, {'packages': {'toml': '0.0.1', 'h5netcdf': '1', 'tifffile': '1'}}])
def test_a_build_that_does_not_match_the_version_or_the_pins_is_refused(dist, tmp_path, change):
    (dist / 'version.json').write_text(json.dumps(version_json(**change)))
    target, problems = package_release.pack(str(dist), str(tmp_path / 'out'), '1.2.3')
    assert target is None and problems and not (tmp_path / 'out' / 'SHA256SUMS').exists()


def test_source_maps_git_data_and_links_are_refused(dist, tmp_path):
    (dist / 'a.js.map').write_text('{}')
    (dist / '.git').mkdir()
    (dist / '.git' / 'HEAD').write_text('x')
    (dist / 'link').symlink_to(dist / 'index.html')
    _, problems = package_release.pack(str(dist), str(tmp_path / 'out'), '1.2.3')
    assert sorted(problems) == ['.git/HEAD is not part of a release', 'a.js.map is not part of a release', 'link is a symbolic link']


def test_a_build_over_the_size_limit_is_refused(dist, tmp_path):
    (dist / 'big.bin').write_bytes(b'0' * 2 * 1024 ** 2)
    target, problems = package_release.pack(str(dist), str(tmp_path / 'out'), '1.2.3', max_mb=1)
    assert target is None and 'over the 1 MB limit' in problems[0]


def test_a_build_without_a_page_or_with_its_own_licence_file_is_refused(dist, tmp_path):
    (dist / 'index.html').unlink()
    (dist / 'LICENSE').write_text('other')
    _, problems = package_release.pack(str(dist), str(tmp_path / 'out'), '1.2.3')
    assert 'LICENSE is already in the built site' in problems and 'index.html is missing from the built site' in problems


def test_the_engine_pin_is_compared_with_the_releases_checksum_file():
    import check_engine_pin
    engine = {'url': 'https://example.org/dl/pkg-1.0-py3-none-any.whl', 'sha256': 'AB' * 32}
    good = f"{'ab' * 32}  pkg-1.0-py3-none-any.whl\n{'cd' * 32}  pkg-1.0.tar.gz\n"
    assert check_engine_pin.problem(engine, good) is None
    assert check_engine_pin.problem(engine, good.replace('ab', 'ef', 1)) is not None
    assert 'does not list' in check_engine_pin.problem(engine, f"{'ab' * 32}  other.whl\n")
    assert check_engine_pin.problem(engine, f"{'ab' * 32} *pkg-1.0-py3-none-any.whl\n") is None


def test_the_engine_is_installed_from_its_release_and_every_place_that_names_it_agrees():
    import engine_requirement
    wanted = engine_requirement.requirement()
    assert wanted == f"pyopia-nst @ {PINS['engine']['url']}#sha256={PINS['engine']['sha256']}"
    assert (ROOT / 'requirements-test.txt').read_text().strip() == wanted
    for name in ('browser-tests.yml', 'release.yml'):
        assert 'tools/engine_requirement.py' in (ROOT / '.github' / 'workflows' / name).read_text()
