---
"pi-edges": patch
---

Split `changesets/action` into the scoped `select-mode`, `version`, and `publish` sub-actions. Main-branch pushes now route once via `select-mode`: the `version` job receives only `contents: write` and `pull-requests: write`, with **no `id-token` grant**, while the `publish` job receives `contents: write` and `id-token: write` but **no PR-write access**. Nothing runs when there is neither an unversioned changeset nor a publishable release.

Add a non-blocking changeset status comment to CI using `pr-status` and `pr-comment`, running only for same-repository pull requests. `pull_request_target` is deliberately **not** used: the test job checks out untrusted fork code with a read-only token, and the small write-scoped comment job never runs for forks. Pin the security properties in `scripts/check-workflows.mjs` and run that contract from `npm run check:workflows` inside CI.
