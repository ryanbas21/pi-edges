This project's tools and skills come from a rigup rig, loaded by direnv.
At the start of a session, read the manifest at `$RIG_MANIFEST`. It lists the available riglets and where their docs are.

## Error handling rules

- Never `throw`, and never let a promise handed to pi reject. Failures are typed Effect errors (`src/errors.ts`); lift code that may throw with `attempt`.
- Never use `console.*` in the extension. pi draws a TUI, so raw output corrupts it. Use `Effect.logWarning`; each host supplies its logger (`src/logger.ts`).
- `orElseSucceed`, `ignore`, `option` and `catch` do not catch defects. Host boundaries go through `advisory` (hooks) or `tool` (tools) in `src/index.ts`.
- Expected situations (a nameless `package.json`, a deleted file) are data, not errors.
