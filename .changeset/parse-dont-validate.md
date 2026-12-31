---
"pi-edges": patch
---

Parse instead of validate: edges and function ids are structured types. Fixes missed effects in paths containing `#`, mis-split private methods, and absolute paths in baselines. Re-run `pi-edges baseline` if yours has cross-file entries. An `effects` rule with category `unknown` is now rejected.
