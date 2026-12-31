This project's tools and skills come from a rigup rig, loaded by direnv.
At the start of a session, read the manifest at `$RIG_MANIFEST`. It lists the available riglets and where their docs are.

## Error handling rules

- Never `throw`, and never let a promise handed to pi reject. Failures are typed Effect errors (`src/errors.ts`); lift code that may throw with `attempt`.
- Never use `console.*` in the extension. pi draws a TUI, so raw output corrupts it. Use `Effect.logWarning`; each host supplies its logger (`src/logger.ts`).
- `orElseSucceed`, `ignore`, `option` and `catch` do not catch defects. Host boundaries go through `advisory` (hooks) or `tool` (tools) in `src/index.ts`.
- Expected situations (a nameless `package.json`, a deleted file) are data, not errors.

## Parse, don't validate

See <https://lexi-lambda.github.io/blog/2019/11/05/parse-don-t-validate/>.

- A check returns a richer type (`parseMutation`, `parseEdgesCommand`, compiled globs), never a `boolean` or `void` that leaves the caller holding the raw input.
- Parse at the boundary (tool input, command arguments, config files) into the data the logic needs. Business rules belong in a parser when they enrich the type.
- Compose parsers (Schema transformations, unions) instead of adding checks downstream. No `as` casts on external data.
- Never encode structure in a string and split it later. Keep the structure (`FunctionId`, `Edge`) and print it once, on the way out (`toFinding`).
