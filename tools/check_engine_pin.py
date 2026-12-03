# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
"""Check that the engine wheel's SHA-256 in tools/bundle.json is the one its release publishes in SHA256SUMS. Usage: check_engine_pin.py"""
import json
import os
import posixpath
import sys
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def published_hash(sums_text, filename):
    """The hash a SHA256SUMS file gives for `filename`, or None."""
    for line in sums_text.splitlines():
        parts = line.split()
        if len(parts) == 2 and parts[1].lstrip('*') == filename:
            return parts[0].lower()
    return None


def problem(engine, sums_text):
    """What is wrong with the pin given the release's SHA256SUMS text, or None."""
    name = posixpath.basename(engine['url'])
    published = published_hash(sums_text, name)
    if published is None:
        return f"the release's SHA256SUMS does not list {name}"
    if published != engine['sha256'].lower():
        return f"tools/bundle.json pins {name} at {engine['sha256']}, but the release's SHA256SUMS gives {published}"
    return None


def main():
    engine = json.load(open(os.path.join(ROOT, 'tools', 'bundle.json')))['engine']
    url = posixpath.dirname(engine['url']) + '/SHA256SUMS'
    with urllib.request.urlopen(url, timeout=60) as response:
        text = response.read(1 << 20).decode('utf-8')
    found = problem(engine, text)
    if found:
        print('engine pin:', found, file=sys.stderr)
        return 1
    print(f"engine pin: {posixpath.basename(engine['url'])} matches the release's SHA256SUMS")
    return 0


if __name__ == '__main__':
    sys.exit(main())
