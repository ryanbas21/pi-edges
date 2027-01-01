---
"pi-edges": minor
---

Generate initial configuration instead of silently passing with zero rules (issue #62 addendum).

- `pi-edges init` / `/edges init` scan the project and write `.pi/edges.json`: boundary rules inferred from filename conventions (`*.utilities`, `*.interfaces`, `*.store`, `*.config`), registry entries for I/O wrappers detected in the project's own sources, no seeded baseline or suppressions, plus .gitignore advice for compiler emit. The summary of inferred conventions is printed for review before enforcement.
- First-use prompt: `check_boundaries` and `/edges check` without a config ask (via `ctx.ui.confirm` + `select`) to generate, run once in advisory mode, or never ask again for this project (`enabled: false` marker, reset by deleting the file). Headless calls print the remediation once instead of fabricating interactivity.
- Declines report recognized effects labelled advisory — never a "clean" verdict; unconfigured checks say "no rules configured" rather than `0 new ... across 0 rules`.
- `pi-edges check` with no project config refuses with exit code 2 and remediation text.
- `/edges config skip` persists the per-project opt-out.
