# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
"""List the Pyodide packages a build loads, with the licence each declares, from the packages themselves.

Usage: third_party_licenses.py dist/pyodide
Prints a Markdown table. The full licence texts travel inside each wheel (dist-info), which the site serves unmodified."""
import json
import os
import re
import sys
import zipfile


def declared_licence(meta):
    m = re.search(r'^License-Expression: (.+)$', meta, re.M)
    if m:
        return m.group(1).strip()
    classifiers = re.findall(r'^Classifier: License :: (?:OSI Approved :: )?(.+)$', meta, re.M)
    if classifiers:
        return '; '.join(classifiers)
    m = re.search(r'^License: (.+)$', meta, re.M)
    return m.group(1).strip()[:60] if m else 'see licence files'


def main(engine):
    """Print the table for a built engine folder (dist/pyodide), whose lock file lists exactly the packages the build carries."""
    lock = json.load(open(os.path.join(engine, 'pyodide-lock.json')))['packages']
    print('| Package | Version | Declared licence | Licence files in wheel |')
    print('|---|---|---|---|')
    for name, p in sorted(lock.items()):
        with zipfile.ZipFile(os.path.join(engine, p['file_name'])) as z:
            meta = next(z.read(n).decode('utf-8', 'replace') for n in z.namelist() if n.endswith('.dist-info/METADATA'))
            files = [n for n in z.namelist() if '.dist-info/' in n and re.search(r'licen[cs]e|copying|notice', n, re.I)]
        print(f"| {name} | {p['version']} | {declared_licence(meta)} | {len(files)} |")


if __name__ == '__main__':
    main(sys.argv[1])
