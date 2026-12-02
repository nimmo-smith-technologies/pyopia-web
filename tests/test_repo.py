# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
"""Repository checks that hold while the site is still a placeholder."""
import hashlib
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent.parent
REPO_URL = 'https://github.com/nimmo-smith-technologies/pyopia-web'
# SHA-256 of the unmodified AGPL-3.0 text from the Free Software Foundation (https://www.gnu.org/licenses/agpl-3.0.txt)
AGPL_SHA256 = '0d96a4ff68ad6d4b6f1f30f713b18d5184912ba8dd389f86aa7710db079abcb0'


def test_licence_text_is_unmodified():
    assert hashlib.sha256((ROOT / 'LICENSE').read_bytes()).hexdigest() == AGPL_SHA256


def test_every_page_links_to_the_repository_at_the_top():
    pages = list((ROOT / 'site').rglob('*.html'))
    assert pages, 'site/ has no pages'
    for page in pages:
        body = page.read_text(encoding='utf-8').split('<body', 1)[1]
        first_link = re.search(r'<a [^>]*href="([^"]+)"', body)
        assert first_link and first_link.group(1) == REPO_URL, page


def test_every_page_has_a_canonical_link():
    for page in (ROOT / 'site').rglob('*.html'):
        assert 'rel="canonical"' in page.read_text(encoding='utf-8'), page


def test_site_loads_nothing_from_other_origins():
    for page in (ROOT / 'site').rglob('*.html'):
        text = page.read_text(encoding='utf-8')
        assert not re.search(r'<(?:script|img|iframe|source|audio|video)[^>]*\ssrc="(?:https?:)?//', text), page
        for link in re.findall(r'<link\s[^>]*>', text):
            if 'rel="canonical"' not in link:
                assert not re.search(r'href="(?:https?:)?//', link), (page, link)


def test_every_page_sets_a_strict_content_security_policy():
    for page in (ROOT / 'site').rglob('*.html'):
        text = page.read_text(encoding='utf-8')
        policy = re.search(r'http-equiv="Content-Security-Policy" content="([^"]+)"', text)
        assert policy, page
        directives = dict(d.strip().split(' ', 1) for d in policy.group(1).split(';') if d.strip())
        assert directives['default-src'] == "'self'" and directives['connect-src'] == "'self'" and directives['object-src'] == "'none'"
        assert "'unsafe-inline'" not in policy.group(1) and "'unsafe-eval'" not in policy.group(1)
