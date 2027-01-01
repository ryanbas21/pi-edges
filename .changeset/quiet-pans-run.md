---
"pi-edges": minor
---

Edges in Effect code are now where an Effect is run: `Effect.run*`, `ManagedRuntime` runs and `runMain`, reported in the new `run` category. Work deferred inside `Effect`, `Stream`, `Sink`, `Channel` or `Layer` callbacks, including `Console`, `Clock`, `Random` and service use, is no longer reported.

Also report effects that previously came back clean: ambient functions passed as values (`xs.map(fetch)`), destructured globals (`const { env } = process`) and string element access (`process["env"]`).

Run `pi-edges baseline` again if you have one, and update any boundary rules that relied on the old Effect findings.
