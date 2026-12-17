# Follow-up to #32: public switch and security workflows (browser/owner)

Marked follow-up for issue #32. The remaining unchecked tasks there cannot be
done through the current GitHub App integration: changing repository
visibility and writing workflow files both need the owner or a browser
session (workflow pushes return `403 Resource not accessible by
integration`). Secret scanning was already verified with no findings
(see #32); do not publish if that state has changed.

## Exact steps

1. Repository Settings -> General -> Danger Zone -> Change visibility ->
   Make public.
2. Add `.github/workflows/codeql.yml` with the content below.
3. Add `.github/workflows/scorecard.yml` with the content below.
4. Settings -> Code security: enable Secret scanning, Push protection and
   Private vulnerability reporting.
5. Settings -> Branches/Rulesets: protect `main` (require pull request and
   status checks), see #13.
6. Tick the remaining boxes in #32 and close it; remove this document.

Pin the action versions below to full commit SHAs before merging, matching
the pinning style of the existing workflows.

## `.github/workflows/codeql.yml`

```yaml
name: CodeQL

on:
  push:
    branches: [main]
  pull_request:
    branches: [main]
  schedule:
    - cron: "23 4 * * 1"

permissions: {}

jobs:
  analyze:
    name: Analyze (${{ matrix.language }})
    runs-on: ubuntu-latest
    permissions:
      security-events: write
      contents: read
    strategy:
      fail-fast: false
      matrix:
        language: [javascript-typescript]
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - uses: github/codeql-action/init@v4
        with:
          languages: ${{ matrix.language }}
      - uses: github/codeql-action/analyze@v4
        with:
          category: "/language:${{ matrix.language }}"
```

## `.github/workflows/scorecard.yml`

```yaml
name: OpenSSF Scorecard

on:
  push:
    branches: [main]
  schedule:
    - cron: "31 5 * * 2"

permissions: {}

jobs:
  analysis:
    name: Scorecard analysis
    runs-on: ubuntu-latest
    permissions:
      security-events: write
      id-token: write
      contents: read
      actions: read
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - uses: ossf/scorecard-action@v2
        with:
          results_file: results.sarif
          results_format: sarif
          publish_results: true
      - uses: github/codeql-action/upload-sarif@v4
        with:
          sarif_file: results.sarif
```
