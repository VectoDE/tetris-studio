# Follow-up: red security scans on main (Trivy, Rust osv-scanner)

Marked follow-up for #35 and #37. Both are documentation-only pull requests
from `main`, and both fail the same two checks, so the failures pre-date
those changes and exist on `main`:

- `Container image scan (Trivy)` — failure
- `Rust dependency audit (osv-scanner, src-tauri/Cargo.lock)` — failure

Green on the same runs: lint/typecheck/test/build (web), multiplayer server
typecheck, account pages, dependency audit, workflow/Dockerfile lint and the
Docker smoke test. Check-run logs and annotations are not readable through
the current GitHub App integration, so the exact CVE list needs a browser
session or an owner with log access.

## Exact next steps

1. Open the failing Trivy and osv-scanner jobs from #35/#37 in the browser
   and record every CVE/GHSA id, package and fixed version.
2. Rust: update the affected crates in `src-tauri/Cargo.lock`
   (`cargo update -p <crate>`), re-run the audit, and note any crate that
   has no fixed version yet with a dated risk acceptance in this file.
3. Container image: update the base image / OS packages in the Dockerfile
   to the fixed versions from the Trivy report; if a finding has no fix,
   document it here with severity, reachability and review date instead of
   silencing the scan.
4. Re-run both checks on the fix PR; merge only when both are green or every
   remaining finding is documented as above. Then remove this document and
   merge the blocked documentation PRs #35/#37.
