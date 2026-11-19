# Known residual risks

Security findings that were checked and accepted, with the reason and what
would change the decision. Re-check them whenever the named dependency or
code changes.

| Topic | Where | Why it stays | Revisit when |
| --- | --- | --- | --- |
| `glib` 0.18.5: unsound `VariantStrIter` iterator (RUSTSEC-2024-0429, GHSA-wrw7-89jp-8q8g, CVSS 6.9) | `src-tauri/Cargo.lock`, Linux desktop build only, pulled in by Tauri's GTK 3 stack (`gtk` 0.18 → `glib` 0.18) | The fix is in `glib` 0.20, which needs the GTK 4 bindings. Tauri 2 still depends on GTK 3, so the version cannot be raised from this repository. The app code does not use `glib::VariantStrIter`. The CI gate (`cargo-audit` job) reports it but does not fail on it (score below 7.0). | Tauri moves to GTK 4 or `gtk` 0.18 gets a patched `glib`. |
| Load shedding with `503` while the password-hashing pool is full | `src/server/httpApi.ts`, `server/README.md` ("Load shedding") | Intended: refusing early is safer than an unbounded queue. Unknown and known e-mails behave the same, so it reveals nothing about accounts. Monitored via `tetris_http_overloaded_total`. | The rate of `503` stays high outside attacks (then scale the gateway). |
| `msstore reconfigure --clientSecret` takes the secret as a command-line argument | `.github/workflows/release.yml`, job `microsoft-publish` | The Microsoft Store Developer CLI documents no environment variable or stdin input for the secret (only `--clientSecret` or a certificate, whose password is again an argument). The job runs on a fresh GitHub-hosted runner with only this repository's steps, and GitHub masks the secret in logs. | The CLI gains an environment-variable or stdin option, or the job moves to a self-hosted runner (then switch to the certificate thumbprint from the machine store). |
| Registration time differs slightly between a new and an already used e-mail | `src/server/accountService.ts` (`registerAccount`) | Both paths compute the password hash before the lookup, which dominates the time. Only the new-account path adds two database writes (a few milliseconds), and registration is limited to 5 per hour and network. | Registration limits are raised substantially. |
