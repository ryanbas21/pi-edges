This project's tools and skills come from a rigup rig, loaded by direnv.
At the start of a session, read the manifest at `$RIG_MANIFEST`. It lists the available riglets and where their docs are.

## Error handling rules

- Never `throw`, and never let a promise handed to pi reject. Failures are typed Effect errors (`src/errors.ts`); lift code that may throw with `attempt`.
- Never use `console.*` in the extension. pi draws a TUI, so raw output corrupts it. Use `Effect.logWarning`; each host supplies its logger (`src/logger.ts`).
- `orElseSucceed`, `ignore`, `option` and `catch` do not catch defects. Host boundaries go through `advisory` (hooks) or `tool` (tools) in `src/index.ts`.
- Expected situations (a nameless `package.json`, a deleted file) are data, not errors.

## Parse, don't validate

See <https://lexi-lambda.github.io/blog/2019/11/05/parse-don-t-validate/>.

The target architecture is **Schema-first domain parsing**: raw values are temporary boundary inputs; parsed domain values are what application logic accepts. Do not define a loose structure and then repeatedly validate it in consumers.

- A check returns a richer type (`parseMutation`, `parseEdgesCommand`, compiled globs), never a `boolean` or `void` that leaves the caller holding the raw input.
- Parse at every trust boundary (tool input, command arguments, config files, TypeScript syntax projections, filesystem metadata, cache entries, package manifests) into the exact data the next layer needs.
- **Schema is the runtime source of truth for domain data.** Define the schema first and derive the TypeScript type from it (`typeof MySchema.Type`); do not maintain a separate interface/type and a parallel decoder that can drift.
- Use `Schema.Struct`, `Schema.Union` / tagged structs, refinements, and transformations to produce normalized, branded, or otherwise enriched values. Put business invariants in the parser when they can be established at the boundary.
- Compose schemas and transformations rather than scattering checks through business logic. Once a value has been parsed, downstream code must rely on its invariants instead of re-validating them.
- No unchecked `as` casts on external or persisted data. Brand constructors must not pretend to validate: expose schema-backed decoders for untrusted strings, and keep any trusted constructors narrow, explicit, and internal.
- Represent meaningful alternatives with discriminated unions (for example missing, malformed, ambiguous, unresolved, resolved). Do not collapse domain states into `undefined`, booleans, sentinel strings, or empty objects when those states affect behavior.
- Keep syntax facts, semantic facts, graph facts, and presentation values distinct. A syntax parser should not smuggle unresolved syntax into a semantic type.
- Use Effect `Data` constructors when they materially improve immutable domain values, equality, or tagged-enum ergonomics. Do not create a second hand-maintained model beside Schema: Schema remains the parser/type contract, and Data is an implementation aid, not a substitute for parsing.
- Never encode structure in a string and split it later. Keep the structure (`FunctionId`, `Edge`) and print it once, on the way out (`toFinding`).

## Schema / PDV review checklist

A change that introduces or changes a domain value should answer all of these in code review:

1. What is the untrusted input boundary?
2. Which Schema parses it, and is the public domain type derived from that schema?
3. Which invariants are guaranteed after parsing?
4. Are all meaningful outcomes represented in a discriminated union?
5. Can downstream consumers remove defensive checks because the parser guarantees the invariant?
6. Are there any unchecked assertions, sentinel values, parallel interfaces, or optional fields that hide distinct states?
7. Are malformed, missing, ambiguous, and boundary-case inputs covered by tests?

A PR is not complete merely because it adds a schema-shaped validator. The parsed result must be the value consumed by business logic.
