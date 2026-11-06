# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
"""Check that source files carry the SPDX licence and copyright lines. Run from the repository root."""
import subprocess
import sys

CHECKED = ('.py', '.js', '.mjs', '.html', '.css')
LICENCE = 'SPDX-License-Identifier: AGPL-3.0-or-later'
HOLDER = 'SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited'


def main():
    files = subprocess.run(['git', 'ls-files'], capture_output=True, text=True, check=True).stdout.split()
    bad = []
    for f in files:
        if f.endswith(CHECKED):
            with open(f, encoding='utf-8') as fh:
                head = fh.read(600)
            if LICENCE not in head or HOLDER not in head:
                bad.append(f)
    for f in bad:
        print('missing SPDX header:', f)
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())
