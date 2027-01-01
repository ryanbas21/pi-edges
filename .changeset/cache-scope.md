---
"pi-edges": patch
---

Cache rework from iteration feedback on #62:

- Cache keys hash only the `effects` registry, so tuning boundary rules or suppressions no longer re-analyzes every file.
- `makeCache` now exposes `beginIndex(cwd)`: the project config and analyzer version are read once per indexing pass instead of once per file, and the analyzer version is recomputed per pass (previously memoized for the process), so editing pi-edges itself takes effect on the next reindex in a live session.
- Full indexes prune orphaned on-disk cache entries for deleted or renamed files.
