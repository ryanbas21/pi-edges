# Parser evolution notes

These notes capture the intended direction for extending pi-edges' parser and analyzer. They are design constraints, not a commitment to implement every stage at once.

## Parse, then enrich

Prefer parsing source into a new, richer domain type at each stage. Avoid a validation pipeline that repeatedly checks whether raw values have a shape and then passes the same weakly typed values onward.

A useful progression is:

1. **Syntax facts** — declarations, imports, identifiers, call expressions, construction, property access, source spans.
2. **Binding facts** — which declaration an identifier refers to, including shadowing and aliases.
3. **Call facts** — resolved local/imported targets, receiver and argument relationships, and unresolved reasons.
4. **Effect facts** — direct primitive, category, confidence, source location, and provenance.
5. **Graph facts** — propagated effects and call edges, preserving the origin of each fact.

Each stage should return a distinct enriched type. Keep the previous information available where it contributes to diagnostics or later analysis; do not flatten away provenance prematurely.

## Keep uncertainty explicit

A parseable file is not necessarily semantically resolved. Preserve unresolved calls as explicit facts with a reason and location. Never infer purity from missing resolution, unsupported syntax, or incomplete project context.

Syntax recognition should be conservative about what it claims. For example, comments and string contents are not executable references; a syntactic identifier match is still not proof that the identifier is a global primitive. Binding enrichment should establish that distinction before high-confidence effect claims are made.

## Avoid validation-shaped architecture

Use the TypeScript parser's syntax tree as the input contract for syntax extraction. Do not add a second schema-validation layer around values already produced by trusted parser stages. For external inputs, parse once into a domain type that represents the useful result and any recoverable uncertainty.

Prefer:
- `parseSource: SourceText -> ParsedModule`
- `enrichBindings: ParsedModule -> BoundModule`
- `resolveCalls: BoundModule -> ResolvedModule`
- `inferEffects: ResolvedModule -> EffectFacts`

Avoid:
- `isValidSourceShape`
- `validateParsedModule`
- `validateResolvedModule`
- passing the same un-enriched record through each stage

This does not mean ignoring malformed source. TypeScript already exposes parse diagnostics; retain them as parse facts and let the rest of the project continue where possible.

## Incremental opportunities

- Reuse the TypeScript SourceFile and syntax-derived facts instead of walking source text repeatedly.
- Carry stable source spans and declaration identities through binding and call resolution.
- Distinguish syntactically recognized primitives from binding-confirmed globals and imported APIs.
- Preserve unresolved reasons (dynamic dispatch, dependency injection, callback registration, missing source, unsupported syntax) as data.
- Make effect propagation a pure enrichment step over resolved call facts, with provenance for every inherited edge.
- Keep cache keys tied to the inputs of each enrichment stage, so changing policy does not invalidate syntax or binding facts unnecessarily.
