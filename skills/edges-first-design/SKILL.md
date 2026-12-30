---
name: edges-first-design
description: Plan a TypeScript or JavaScript change around existing effect edges. Use when implementing a feature, refactoring, fixing a bug, or adding behavior in TS/JS — the pi-edges tools are available and the task is code change, not a question, review, or diagram request.
---

# Edges-first design

Pi-edges helps keep TypeScript/JavaScript code organized around a **core/shell boundary**:

- **Core** functions take values and return values. They should not perform I/O, read clocks or randomness, mutate external state, or log.
- **Shell** functions perform effects and orchestrate calls to effectful capabilities.

The analyzer maps recognized effects to functions, follows statically resolved local and supported cross-file calls, and reports unresolved calls separately. Its output is architectural guidance, not a proof of purity.

**Trigger on implementation, refactor, bug-fix, or behavior-change prompts in TS/JS only.** Do not run this workflow for questions, reviews, docs-only changes, or diagram requests.

## Workflow

1. **Scope the change.** Identify the files you expect to create or modify using ordinary file and symbol search. Do not begin with a repository-wide effect scan.
2. **Inspect the relevant edges.** Run `find_edges` on the target files and directly related files only. Do not pass the repository root, a directory-wide glob, or an exploratory list of every plausible file.
3. **Resolve one uncertainty at a time.** Use `trace_effect` or `impact_analysis` for a single function at a known seam. `export_graph` resolves the whole call graph; use it only when a human-facing diagram is requested, never for planning or scope discovery.
4. **Classify the functions.** Separate direct effects, inherited effects, and unresolved calls. An `unknown` call is not evidence of purity. Inspect relevant injected dependencies and dynamic dispatch manually.
5. **Choose the seam.** For each new effect, either:
   - **Inject a value or capability** — pass `now`, an ID, a response, a stream, or a logger into the core function.
   - **Move the operation outward** — let an orchestration/shell module obtain the value or perform I/O, then pass the result into pure logic.
   
   Prefer the design that keeps the largest useful portion of the change in core code.
6. **Implement without spreading effects.** Keep functions identified as pure/core candidates free of new effects. Reuse existing shell modules where appropriate rather than introducing another effect boundary.
7. **Validate the changed seam.** Re-run `find_edges` on changed files and run `check_boundaries` when the project has boundary policies. Confirm that new effects are owned by the intended shell layer and that unresolved calls have been reviewed.
8. **Report the topology change.** State which files own effects, whether any function changed from core to shell, and which values/capabilities are now injected.

## Effect recognition notes

Pi-edges uses syntactic and import-based recognition. It does not use TypeScript's full type checker to infer arbitrary runtime behavior. The following notes help interpret reports; they are not an exhaustive API catalogue.

### JavaScript and platform APIs

Recognized patterns include common network, filesystem, process, clock, random, timer, storage, DOM, and logging APIs. Module-based rules can recognize static imports as well as literal `require("module")` and dynamic `import("module")` calls. A lexically shadowed local or parameter named `require` is not treated as Node's module loader.

Process-related recognition includes supported process and child-process APIs and selected stream-related operations. Do not assume that every custom stream abstraction or arbitrary stream pipeline is understood.

### Effect library

The analyzer recognizes selected operations by their imported Effect module namespace. Root namespace imports are supported, for example:

```ts
import * as Effect from "effect";
import * as FileSystem from "@effect/platform";
```

Recognized effect-producing operations include selected `Effect` operations (notably `Effect.sleep` and `Effect.log*`), Console logging methods, Random generation/shuffle methods, clock/time operations, and HTTP client request methods. Namespace membership alone does not make every property effectful: configuration and layer members such as `Console.layer`, `Console.withConsole`, `Random.layer`, and `Random.withSeed` are intentionally not classified as effects.

Service tags represent capabilities. Supported service acquisition includes filesystem, child-process/stdio, terminal, HTTP client, and key-value storage services. The analyzer distinguishes an actual supported acquisition form from merely referring to a tag: a bare expression such as `FileSystem.FileSystem` is not, by itself, an effect. Supported forms include yielding a service tag and yielding a service tag after piping it into an Effect operation.

Do not generalize these rules to arbitrary custom services, methods on service values, or every Effect API. If a service operation is not recognized, treat it as unresolved/unknown and inspect it rather than assuming it is pure.

## Worked example: token refresh in `oidc-client`

Suppose a change touches `token.utils.ts`, `client.store.ts`, and `client.workflows.ts`. Before editing, inspect only those files:

```
find_edges paths=["packages/oidc-client/src/token.utils.ts",
                  "packages/oidc-client/src/client.store.ts",
                  "packages/oidc-client/src/client.workflows.ts"]
```

An illustrative report might show:

```
token.utils.ts:12 isExpiryWithinThreshold -> Date.now [clock/high]
client.store.ts:5 readTokens -> localStorage.getItem [storage/high]
client.store.ts:5 saveTokens -> localStorage.setItem [storage/high]
client.workflows.ts:42 exchangeToken -> fetch [network/high]

Design notes:
Pure/core candidates (inject values, not calls):
  packages/oidc-client/src/token.utils.ts#isExpiryWithinThreshold (clock — pass `now` in to make it pure)
Existing effect edges:
  packages/oidc-client/src/client.store.ts#readTokens — reaches storage through localStorage.getItem
```

Use that information to keep the boundary deliberate:

- Add `now: number` to `isExpiryWithinThreshold`; do not let it call `Date.now()`.
- Keep token persistence in the store/shell layer.
- Let the workflow orchestrate the network request and storage, and pass the current time into the pure expiry helper.
- Re-run `find_edges` on the three files. The expiry helper should no longer have a clock edge.

The exact report depends on the source and the analyzer's supported syntax; the snippet above is illustrative, not a guaranteed output.

## Anti-patterns

- **Scanning the repository to discover scope.** Find the likely target files first, then run a narrow `find_edges` query.
- **Using a full graph as a planning shortcut.** `export_graph` is for requested diagrams, not implementation planning.
- **Treating missing edges as proof of purity.** Inspect unresolved calls, injected dependencies, and APIs outside the recognized patterns.
- **Assuming every Effect namespace member is effectful.** Configuration/layer members can be pure; use the reported recognized operations and inspect uncertain cases.
- **Treating a service tag reference as service acquisition.** Verify that the code actually acquires/yields the service in a supported form.
- **Adding `Date.now()` or `Math.random()` to a core helper.** Obtain the value at the shell and inject it.
- **Adding network or filesystem calls to a utility/domain module for convenience.** Put the operation at an outer boundary and pass data/capabilities inward.
- **Ignoring `unknown` findings.** Unresolved calls need review; they are not safe-to-ignore purity results.
- **Running `trace_effect` or `impact_analysis` across many functions speculatively.** Use them for one known function at an uncertain seam.

## Reporting checklist

When finishing an implementation, summarize:

- Which files own the direct effects.
- Which functions remain core or became shell.
- Which values/capabilities are injected to keep core logic pure.
- Any unresolved calls or unsupported APIs that still need manual review.
- Whether `find_edges` and applicable boundary checks were rerun.
