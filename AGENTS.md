# AGENTS.md

## Session setup

This project's tools and skills come from a RigUp rig, loaded by `direnv`.

At the start of each session, read the manifest at `$RIG_MANIFEST`. It lists the available riglets and their documentation. Consult relevant riglet documentation before using unfamiliar tools or workflows.

## Core principles

### Abstraction

Don't start with an abstraction. Start with concrete working examples, identify their common structure, and extract the smallest useful abstraction.

Build abstractions that make independently useful pieces of code compose, not abstractions that merely eliminate duplicated lines.

Before introducing an abstraction, ask:

1. What concrete examples demonstrate that it is needed?
1. What new combinations or capabilities does it enable?
1. Does it make the application easier to understand than the original implementations?

Prefer existing Effect abstractions over custom frameworks. Don't generalize around hypothetical future requirements.

### Capability-oriented design

Services expose cohesive capabilities, not concrete infrastructure.

- Business logic declares its dependencies through Effect's environment (`R`).
- Keep service interfaces small and focused on meaningful domain or application boundaries.
- Provide implementations through `Layer`, composed at the application boundary.
- Keep domain logic independent of infrastructure.
- Avoid global dependencies, giant service interfaces, and unnecessary service abstractions.

## Hard requirements

### Error handling

- Never `throw`. Never allow a Promise handed to pi to reject. Failures must be represented as typed Effect errors (`src/errors.ts`).
- Lift potentially throwing operations with `Effect.try` / the project's `attempt` helper.
- Never use `console.*` in the extension. pi renders a TUI, so raw output corrupts it. Use `Effect.logWarning`; each host supplies its logger (`src/logger.ts`).
- `orElseSucceed`, `ignore`, `option`, and `catch` do not catch defects. Host boundaries must go through `advisory` (hooks) or `tool` (tools) in `src/index.ts`.
- Expected situations, such as a missing `package.json` or deleted file, are data, not errors. Represent them explicitly rather than treating them as exceptional failures.

### Effect

- This project uses Effect v4. Never use v3 APIs or examples.
- Check signatures in `node_modules/effect/src` before using unfamiliar APIs.
- Prefer Effect modules (`FileSystem`, `Path`, etc.) over `node:*` equivalents.
- Prefer Effect's existing abstractions (`Schema`, `Stream`, `Schedule`, `Layer`, `Scope`, `Ref`, `Queue`, etc.) over custom implementations.
- Compose Layers at application boundaries.
- Keep services cohesive and business logic independent of infrastructure.

### Parse, don't validate

The target architecture is **Schema-first domain parsing**, with an imperative shell and functional core.

Raw values are temporary boundary inputs. Application logic should operate on parsed domain values, not loose structures that consumers repeatedly validate.

Parse at the boundary into the exact type the next layer requires. Reuse and compose schemas rather than scattering checks throughout the application.

- **Parsing produces useful types.** A check should return a richer value (`parseMutation`, `parseEdgesCommand`, compiled globs), not a `boolean` or `void` that leaves the caller holding raw input.
- **Parse at every trust boundary.** This includes tool input, command arguments, configuration files, TypeScript syntax projections, filesystem metadata, cache entries, and package manifests.
- **Schema is the runtime source of truth for domain data.** Define the schema first and derive the TypeScript type from it (`typeof MySchema.Type`). Never maintain a separate interface and parallel decoder that can drift.
- **Encode invariants in schemas.** Use `Schema.Struct`, `Schema.Union`, tagged structs, refinements, and transformations to produce normalized, branded, or otherwise enriched values. Establish business invariants at the boundary whenever possible.
- **Trust parsed values downstream.** Compose schemas and transformations so consumers can rely on established invariants instead of repeating defensive checks.
- **Don't bypass parsing.** No unchecked `as` casts on external or persisted data. Brand constructors must not pretend to validate. Expose schema-backed decoders for untrusted strings; keep trusted constructors narrow, explicit, and internal.
- **Represent meaningful alternatives explicitly.** Use discriminated unions for states such as missing, malformed, ambiguous, unresolved, and resolved. Don't collapse meaningful domain states into `undefined`, booleans, sentinel strings, or empty objects.
- **Keep semantic boundaries clear.** Syntax facts, semantic facts, graph facts, and presentation values are distinct. A syntax parser must not smuggle unresolved syntax into a semantic type.
- **Use `Data` deliberately.** Use Effect `Data` constructors when they materially improve immutable domain values, equality, or tagged-enum ergonomics. Schema remains the parsing and type contract; Data is an implementation aid, not a substitute for parsing. Don't maintain a second hand-written model beside Schema.
- **Keep structure structured.** Never encode structured data in a string only to split it later. Keep values as structured types (`FunctionId`, `Edge`) and serialize them once at the boundary (for example, in `toFinding`).

## Style preferences

These are defaults, not reasons to make code less clear. Follow established local conventions when they differ.

### Prefer composition

- Prefer `pipe` for short, straightforward compositions.
- Prefer `Effect.gen` when sequential logic, branching, or intermediate values make it clearer.
- Prefer `Match` from `effect/Match` for expressive, typed pattern matching where appropriate.
- Compose service operations rather than manually passing infrastructure through every function.
- Don't force point-free or heavily piped code when direct code is easier to read.

### Avoid common anti-patterns

- Don't use primitive strings for domain identifiers or constrained values. Use branded types, such as `Schema.brand`, or a native TypeScript brand helper.
- Use `string` for genuinely textual data.
- Prefer discriminated unions over boolean parameters when an operation has meaningfully different modes.
- Avoid partial functions: make failure and absence explicit in the return type.
- Prefer parsing into valid domain types over repeatedly validating loose values.

## Schema / Parse-don't-validate review checklist

Every change that introduces or modifies a domain value should address these questions in code review:

1. What is the untrusted input boundary?
1. Which Schema parses it? Is the public domain type derived from that schema?
1. Which invariants are guaranteed after parsing?
1. Are all meaningful outcomes represented by discriminated unions?
1. Can downstream consumers remove defensive checks because the parser guarantees the invariant?
1. Are there unchecked assertions, sentinel values, parallel interfaces, or optional fields hiding distinct states?
1. Are malformed, missing, ambiguous, and boundary-case inputs covered by tests?

A change is not complete merely because it adds a schema-shaped validator. The parsed result must be the value consumed by business logic.
