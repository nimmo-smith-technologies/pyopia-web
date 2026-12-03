# Contributing

Thanks for helping. Bug reports, test results from new devices and browsers, instrument profiles and code are all welcome.

## Before you start

- Open an issue for anything larger than a small fix, so we can agree the approach.
- Keep to the plain approach in the code: no framework, one worker, Python modules in `pysrc/`, settings described by the schema
  rather than by new code paths.
- Do not add third-party scripts, fonts or other resources loaded from another origin. The site serves everything itself.
- Do not add measurements or claims you have not reproduced. Give the versions (Python, Pyodide, PyOPIA, packages) with any result.
- Be kind. See the [Code of Conduct](CODE_OF_CONDUCT.md).

## Sign off your commits

This project uses the Developer Certificate of Origin (DCO). Add a sign-off line to each commit with `git commit -s`:

```
Signed-off-by: Your Name <you@example.com>
```

That line states that you wrote the change or have the right to submit it under this project's licence, as set out below.

```
Developer's Certificate of Origin 1.1

By making a contribution to this project, I certify that:

(a) The contribution was created in whole or in part by me and I
    have the right to submit it under the open source license
    indicated in the file; or

(b) The contribution is based upon previous work that, to the best
    of my knowledge, is covered under an appropriate open source
    license and I have the right under that license to submit that
    work with modifications, whether created in whole or in part
    by me, under the same open source license (unless I am
    permitted to submit under a different license), as indicated
    in the file; or

(c) The contribution was provided directly to me by some other
    person who certified (a), (b) or (c) and I have not modified
    it.

(d) I understand and agree that this project and the contribution
    are public and that a record of the contribution (including all
    personal information I submit with it, including my sign-off) is
    maintained indefinitely and may be redistributed consistent with
    this project or the open source license(s) involved.
```

## Licence of contributions

Contributions are licensed under the project licence, `AGPL-3.0-or-later`. New source files start with:

```
SPDX-License-Identifier: AGPL-3.0-or-later
SPDX-FileCopyrightText: <year> <copyright holder>
```

Use the comment style of the file's language. The first header line of a file already in the project shows the holder to use.

## Checks

Run before you open a pull request:

```
python -m pip install -r requirements-dev.txt -r requirements-test.txt
flake8
python tools/check_headers.py
pytest
node --test "tests/*.test.mjs"
```

CI runs the same checks, plus a sign-off check on pull requests.

## Releasing

Releases are made by the maintainer. Pushing an annotated tag `vX.Y.Z` on a commit that is on `main` runs the Release workflow. The tag's message
becomes the release notes, so write them as the message. The workflow:

1. Runs the same checks as CI.
2. Builds the site with the version from the tag, checking every download against `tools/bundle.json`.
3. Runs the browser tests.
4. Packs `pyopia-web-X.Y.Z.zip` (the site, with `LICENSE` and `THIRD_PARTY_LICENSES.md` at its root) and a `SHA256SUMS` file, and checks that
   `version.json` names the same version and pins as `tools/bundle.json`.
5. Publishes both files as a GitHub release.

Run it by hand from the Actions tab to rehearse: it stops after step 4 and keeps the zip as a workflow artifact, with version 0.0.0.
To pack a local build: `python tools/build.py --version X.Y.Z` then `python tools/package_release.py --version X.Y.Z`.

## Security

Report vulnerabilities as described in [SECURITY.md](SECURITY.md), not in a public issue.
