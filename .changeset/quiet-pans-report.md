---
"pi-edges": patch
---

Fix inaccurate design notes. `new Date()` and same-file inherited effects are now described correctly, callers are no longer told to inject values they never read, and files with unresolved calls are reported as "purity unknown" instead of pure.
