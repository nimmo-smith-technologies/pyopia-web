# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
"""Check that every commit in a range carries a Signed-off-by line. Usage: check_dco.py BASE HEAD"""
import re
import subprocess
import sys


def main(base, head):
    shas = subprocess.run(['git', 'rev-list', '--no-merges', f'{base}..{head}'], capture_output=True, text=True,
                          check=True).stdout.split()
    bad = []
    for sha in shas:
        msg = subprocess.run(['git', 'show', '-s', '--format=%B', sha], capture_output=True, text=True, check=True).stdout
        if not re.search(r'^Signed-off-by: .+ <.+>$', msg, re.M):
            bad.append(sha[:10])
    for sha in bad:
        print('no Signed-off-by:', sha)
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1], sys.argv[2]))
