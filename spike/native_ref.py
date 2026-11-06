# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Nimmo Smith Technologies Limited
"""Native reference run. Usage: native_ref.py STEPZ N OUTDIR DATADIR"""
import glob
import json
import os
import resource
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import holo_run  # noqa: E402

step_z = float(sys.argv[1])
n = int(sys.argv[2])
out = sys.argv[3]
data = sys.argv[4]
files = sorted(glob.glob(os.path.join(data, '*.pgm')))[:n]
t = time.perf_counter()
r = holo_run.run(files, out, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'config-holo.toml'), step_z=step_z)
r['total_seconds'] = round(time.perf_counter() - t, 2)
r['peak_rss_mb'] = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss // 1024
json.dump(r, open(out + '/run.json', 'w'), indent=1, default=str)
print(json.dumps({k: r[k] for k in ('versions', 'total_seconds', 'peak_rss_mb')}), [x['seconds'] for x in r['rows']])
