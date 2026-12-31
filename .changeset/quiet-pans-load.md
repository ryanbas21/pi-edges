---
"pi-edges": patch
---

Fix install and startup failures: load `@effect/platform-node` by subpath so `redis` is not required, pin it to the matching `effect` version, and load the extension from source so git installs work without a build.
