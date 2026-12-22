# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
"""The parts of tools/build.py that do not need the Pyodide download."""
import json
import pathlib
import sys
import zipfile

import pytest

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tools'))
import build  # noqa: E402


def test_the_pages_own_files_get_the_build_version_in_their_address():
    html = (ROOT / 'site' / 'index.html').read_text(encoding='utf-8')
    stamped = build.stamp_html(html, 'abc123')
    for name in ('style.css', 'schema.js', 'profiles.js', 'analysis.js', 'embed.js', 'theme.js'):
        assert f'"{name}?v=abc123"' in stamped and f'"{name}"' not in stamped
    assert len(stamped) > len(html) > 0
    assert 'https://github.com' in stamped                      # other addresses are left alone


def test_the_lock_file_is_cut_down_to_what_is_needed():
    lock = {'info': {'python': '3.14.2'}, 'packages': {
        'a': {'version': '1', 'depends': ['b', 'matplotlib']}, 'b': {'version': '2', 'depends': []},
        'matplotlib': {'version': '3', 'depends': ['b']}, 'unused': {'version': '4', 'depends': []}}}
    trimmed, names = build.trim_lock(lock, ['a'], {'matplotlib'})
    assert names == ['a', 'b'] and trimmed['packages']['a']['depends'] == ['b'] and trimmed['info'] == lock['info']
    with pytest.raises(SystemExit):
        build.trim_lock(lock, ['not-there'], set())


def test_names_are_normalised_like_package_indexes_do():
    assert build.norm('Typing_Extensions') == 'typing-extensions'


def test_archives_are_reproducible_and_complete(tmp_path):
    files = [('b.txt', b'2'), ('a/x.txt', b'1')]
    build.zip_tree(str(tmp_path / 'one.zip'), files)
    build.zip_tree(str(tmp_path / 'two.zip'), list(reversed(files)))
    assert (tmp_path / 'one.zip').read_bytes() == (tmp_path / 'two.zip').read_bytes()
    assert zipfile.ZipFile(tmp_path / 'one.zip').namelist() == ['a/x.txt', 'b.txt']


def test_the_licence_list_must_match_the_build_both_ways():
    notice = '| Package | Version | Declared licence |\n|---|---|---|\n| numpy | 2.4.6 | BSD |\n| gone | 1.0 | MIT |\n'
    missing, stale = build.licence_gaps(notice, {'numpy': '2.4.6', 'new': '3.0'})
    assert missing == ['new 3.0'] and stale == ['gone 1.0']
    assert build.licence_gaps(notice, {'numpy': '2.4.6', 'gone': '1.0'}) == ([], [])


def test_the_pinned_inputs_are_complete():
    cfg = json.loads((ROOT / 'tools' / 'bundle.json').read_text())
    assert cfg['pyodide']['url'].startswith('https://') and len(cfg['pyodide']['sha256']) == 64
    assert all(len(w['sha256']) == 64 and w['version'] for w in cfg['wheels'].values())
    assert not set(cfg['packages']) & set(cfg['leave_out'])
