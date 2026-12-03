# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
"""Print the pip requirement for the engine wheel pinned in tools/bundle.json, with its hash. The wheel is on its GitHub release, not on PyPI.
Usage: python -m pip install --no-deps --ignore-requires-python "$(python tools/engine_requirement.py)" """
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def requirement():
    engine = json.load(open(os.path.join(ROOT, 'tools', 'bundle.json')))['engine']
    return f"{engine['distribution']} @ {engine['url']}#sha256={engine['sha256']}"


if __name__ == '__main__':
    print(requirement())
