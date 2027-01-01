# Schema / Parse, Don't Validate audit

This audit records concrete follow-up work found while changing module facts to be parsed by their schemas. It intentionally distinguishes architectural defects from ordinary discriminated-union narrowing: matching on `_tag` is appropriate when it exhaustively interprets a real union.

## Addressed in this change

### `src/modules/modules.ts` — high

Previously, `ImportSchema` and `ExportSchema` used plain strings, while the AST parser constructed object literals directly and returned them as domain types. The schemas were not the construction boundary. Default re-exports also overloaded the ordinary `imported` string with the sentinel `"default"`.

The parser now:
- uses the existing branded identity schemas for binding names, module specifiers, and function names;
- extracts syntax candidates from TypeScript AST nodes and decodes every semantic import/export through the corresponding schema;
- models a default imported name as an explicit `Default` variant, distinct from a named imported binding;
- exposes a projection to the resolver for the string name required by module lookup.

The cache decoder and linker were updated to preserve and consume the explicit imported-name variant.

## Findings for follow-up

### `src/bindings/bindings.ts` and `src/effects/edge.ts` — high

The identity schemas currently use `Schema.String.pipe(Schema.brand(...))`. Branding gives the compiler a nominal distinction, but by itself it does not establish domain invariants such as non-emptiness, normalization, or syntactic validity. The comments on `asBindingName` and `asModuleSpecifier` currently claim non-empty parsing, which the schemas do not enforce.

Recommended follow-up:
- decide the actual invariants for each identity (empty module specifiers, empty function names, path normalization, etc.);
- encode those invariants in the schemas with refinements or transformations;
- expose effectful decoders for untrusted/persisted values and narrowly scoped constructors for values proven by a syntax boundary;
- avoid using a brand decoder as evidence of validation when it only brands a string.

### `src/project/config.ts` and `src/analysis/core.ts` — medium/high

The config JSON schema parses raw effect rules as strings, then `defaults` maps them through the separately declared `EffectRuleInput` / `EffectRule` types and `effectRule` constructor. This is an understandable normalization step, but the final semantic rule model is not itself derived from a schema. There is also a hand-maintained `ProjectConfig` type alongside the decoded config shape.

Recommended follow-up:
- define a schema for the normalized project configuration, including branded module and binding names;
- make the config boundary decode directly to that normalized type (including defaults);
- derive `ProjectConfig`, `EffectRule`, and input types from the relevant schemas rather than maintaining parallel interfaces;
- keep the current compiled-glob transformation as a positive example of parsing into a useful runtime value.

### `src/project/baseline.ts` — medium

`BaselineEntry` and `BoundaryBaseline` are hand-written interfaces that duplicate the structures in `BaselineSchema`. The file does decode persisted JSON, but its public domain types can drift from the schema.

Recommended follow-up:
- export schema-derived types;
- make baseline creation produce the parsed/normalized baseline type;
- validate writes through the same schema used for reads.

### `src/project/project.ts` and `src/project/workspace.ts` — high

The package manifest schema leaves `exports` as `Schema.Unknown`, and `Package` carries it as `unknown`. Workspace resolution then recursively inspects arbitrary objects and arrays with `Predicate` checks. This pushes parsing and interpretation of a high-impact manifest field into resolver business logic.

Recommended follow-up:
- parse package exports into a recursive JSON value and then into explicit export-map / conditional-target variants;
- represent valid string targets, condition maps, arrays, null/blocked targets, and unsupported forms distinctly;
- make workspace candidate resolution consume that parsed model, not `unknown`;
- test conditional exports, subpath maps, arrays, null targets, wildcard keys, and malformed values.

### `src/project/cache.ts` — medium

The cache has a real JSON decoding boundary, which is good. However, it currently has separate stored and semantic representations and manually re-brands module fields in `decodeStoredFacts`. This is now less necessary for imports/exports because their schemas parse the branded fields directly, but other fact fields remain plain strings.

Recommended follow-up:
- define a single schema for cached facts that decodes directly into the semantic `Facts` model;
- version cache entries when the semantic schema changes;
- remove field-by-field rebranding and conversion once the schema owns the complete decode/encode transformation.

### `src/analysis/core.ts` — medium

`Facts` and several nested fact shapes are hand-written interfaces, and the analyzer constructs them directly. Some are trusted AST projections, so not every internal object needs a runtime decoder. However, the persisted cache and linker both depend on these shapes, making drift costly.

Recommended follow-up:
- define schemas for the durable semantic facts (`Direct`, `Unresolved`, calls, pending imports, and `Facts`);
- parse the analyzer's AST projections at the point where syntax facts become durable semantic facts;
- make the cache schema compose those same schemas;
- keep TypeScript compiler nodes out of the durable domain model.

### `src/presentation/policy.ts` — lower priority

`BoundaryViolation` is a hand-written projection type. This is currently an internal presentation result, not a trust boundary, so a runtime schema may not be justified. The important rule is to avoid introducing a second schema solely for ceremony. If violations become persisted or cross a plugin/API boundary, define the schema there and derive the type from it.

## Review guidance

- Do not replace every `_tag` comparison with `Match`. A switch or type guard is fine when it is exhaustive and keeps variant-specific behavior local.
- Do not add schemas to ephemeral local variables just to increase schema count.
- Add schemas where data crosses a trust/persistence boundary or where syntax is projected into a durable semantic model.
- A brand is not a refinement. A schema is only useful for PDV when its decoded output is the value downstream logic actually consumes.
- Unsupported syntax must not silently become indistinguishable from an empty result. The module parser's current intentionally unsupported forms should be considered for an explicit diagnostic/result union in a follow-up.

## Follow-up PR stack

The findings above have been split into dependent review units:

- [#94 Refine semantic identity schemas](https://github.com/ryanbas21/pi-edges/pull/94): non-empty refinements for branded identities.
- [#95 Derive normalized config and baseline types from Schema](https://github.com/ryanbas21/pi-edges/pull/95): normalized config and baseline schemas.
- [#96 Parse package exports from manifests with Schema](https://github.com/ryanbas21/pi-edges/pull/96): recursive package-export data replaces `unknown`.
- [#97 Derive analyzer facts and cache entries from Schema](https://github.com/ryanbas21/pi-edges/pull/97): shared durable fact and edge schemas reused by the cache.

These are intentionally stacked on #93 and each other. Keep them as drafts until the complete stack has green typecheck, tests, and install/smoke checks. The package export model currently parses the recursive JSON shape; a future refinement can distinguish subpath-map, condition-map, fallback-array, target, and blocked states if the resolver needs those distinctions as first-class semantics.
