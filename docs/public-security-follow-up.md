# Follow-up to #32: security workflows (browser/owner)

Marked follow-up for issue #32. Done since this document was created
(verified 2026-12-17): the repository is public, secret scanning and push
protection are enabled, auto-delete of merged head branches is on, and a
branch ruleset protects `main`. Still open: the CodeQL and OpenSSF
Scorecard workflow files, because writing `.github/workflows/` through
the current GitHub App integration returns `403 Resource not accessible
by integration` for this repository. Private vulnerability reporting
still needs an owner check in Settings -> Code security.

## Exact remaining steps

1. Add `.github/workflows/codeql.yml` with the content below.
2. Add `.github/workflows/scorecard.yml` with the content below.
3. Settings -> Code security: confirm Private vulnerability reporting.
4. Tick the remaining boxes in #32 and close it; remove this document.

Action versions are pinned to full commit SHAs, matching the pinning
style of the existing workflows (same pins as the sibling repository
Self-Updater after its actions update).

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

permissions:
  contents: read

jobs:
  analyze:
    name: Analyze JavaScript
    runs-on: ubuntu-latest
    timeout-minutes: 20
    permissions:
      security-events: write
      contents: read
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: github/codeql-action/init@915412ff23e8b7659517e607487dbeae018f2934 # v4.39.5
        with:
          languages: javascript-typescript
          queries: security-extended,security-and-quality
      - uses: github/codeql-action/analyze@915412ff23e8b7659517e607487dbeae018f2934 # v4.39.5
        with:
          category: /language:javascript-typescript
```

## `.github/workflows/scorecard.yml`

```yaml
name: OpenSSF Scorecard

on:
  push:
    branches: [main]
  schedule:
    - cron: "31 5 * * 2"
  workflow_dispatch:

permissions:
  contents: read

jobs:
  analysis:
    name: Scorecard analysis
    runs-on: ubuntu-latest
    timeout-minutes: 15
    permissions:
      contents: read
      actions: read
      security-events: write
      id-token: write
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: ossf/scorecard-action@23f22cd43608bae7a1f1fa2603d7314dee9538a5 # v2.6.0
        with:
          results_file: results.sarif
          results_format: sarif
          publish_results: true
      - uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2
        with:
          name: scorecard
          path: results.sarif
          retention-days: 7
      - uses: github/codeql-action/upload-sarif@915412ff23e8b7659517e607487dbeae018f2934 # v4.39.5
        with:
          sarif_file: results.sarif
```
