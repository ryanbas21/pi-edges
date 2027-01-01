---
"pi-edges": minor
---

Report writes to state a function did not create (parameters, module and closure state, imports, `this`) in a new `mutation` category. Resolve built-in methods such as `find`, `then` and `getTime` when syntax shows the receiver's type, instead of reporting them as `unknown`.

Generated `utilities` and `interfaces` rules now forbid `mutation`. Run `pi-edges baseline` again if you have one.
