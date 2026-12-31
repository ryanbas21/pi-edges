---
name: edges-first-design
description: Plan a TypeScript or JavaScript code change when it may add, move, or depend on side effects such as network, database, filesystem, storage, process, clock, randomness, timers, logging, or external state. Use before designing features, bug fixes, or refactors that touch effect ownership or architectural boundaries; skip questions, reviews, docs-only edits, and obviously pure isolated changes.
---

# Edges-first design

Pi-edges helps keep TypeScript/JavaScript code organized around a **core/shell boundary**:

- **Core** functions take values and return values. They should not perform I/O, read clocks or randomness, mutate external state, or log.
- **Shell** functions perform effects and orchestrate calls to effectful capabilities.

The analyzer maps recognized effects to functions, follows statically resolved local and supported cross-file calls, and reports unresolved calls separately. Its output is architectural guidance, not a proof of purity. A core/shell map is a working hypothesis, not a definitive classification: no reported edge means no recognized effect was found in the analyzed scope, not that arbitrary behavior has been proven pure.

**Run this before implementation when the task could change where observable behavior happens.** Good triggers include adding or moving API/database/filesystem calls, persistence, authentication, caching, message publishing, process work, timers, logging, clock/random access, or external-state mutation; refactoring a service/repository/controller/domain function; and changing a shared function's dependencies or purity. A narrow find_edges scan is the cheap first step.

Do not run it for questions, reviews, docs-only changes, comments/formatting, diagram requests, or obviously isolated pure transformations where no effect boundary is in question. If the relevance is uncertain, inspect only the likely target files; do not launch a repository-wide scan.

## Quick trigger guide

| If the task is… | Reach for pi-edges? | First useful action |
| --- | --- | --- |
| Adding an API, database, filesystem, storage, messaging, process, timer, or telemetry interaction | Yes | find_edges on the likely implementation files |
| Moving/refactoring a service, repository, controller, hook, or domain function | Yes, if ownership or callers may change | find_edges, then one trace_effect or impact_analysis if needed |
| Fixing behavior involving external state, time, randomness, or mutation | Usually | Inspect the function and its immediate collaborators |
| Changing a shared function's dependencies or purity | Yes | impact_analysis after the initial file scan |
| Editing docs, comments, formatting, or an isolated pure algorithm | Usually no | Skip unless the change unexpectedly crosses an effect boundary |

## Workflow

### Before implementation: build a small architectural map

1. **Identify the likely change surface.** Use the task description and ordinary symbol/file search to find the files that own the behavior and their immediate collaborators. Do not scan the repository just to discover scope.
2. **Run `find_edges` before designing the change when an effect boundary may be involved.** Pass only the likely target files and immediate collaborators. This is the cheap first step: learn which functions have direct effects, which inherit effects, and which have unresolved calls.
3. **Separate core from shell.**
   - **Functional core:** functions that transform supplied values into results without performing effects. These are the best place for business rules and deterministic decisions.
   - **Imperative shell:** functions that acquire capabilities, perform I/O or mutations, read clocks/randomness, log, or orchestrate effectful work.
   - **Unresolved:** calls the analyzer cannot classify. Do not silently label these pure; inspect only those that could affect the design decision.
4. **Locate the boundary relevant to the task.** Identify the direct effect primitive and the call path by which it reaches the target function. Use `trace_effect` for one specific path or `impact_analysis` for one specific function's callers only when the initial report does not answer the question.
5. **Choose the implementation seam.** Decide whether to keep the effect in an existing shell function/module and pass its result inward, or inject a value/capability into core logic. Prefer extending the existing architecture over creating new layers without need.
6. **State a concise plan.** Before editing, know which files should remain core, which shell owns any new effect, and what values/capabilities cross the boundary.

This reconnaissance should be **targeted and proportionate**. Do not pass the repository root, a directory-wide glob, or an exploratory list of every plausible file. Do not export the full graph for routine planning. The objective is enough architectural context to avoid putting behavior in the wrong layer—not exhaustive analysis.

### During and after implementation

7. **Implement without spreading effects.** Keep functions identified as core free of new effects. Reuse existing shell modules where appropriate; pass values or capabilities inward rather than reaching outward from domain logic.
8. **Re-check the changed seam.** Re-run `find_edges` on changed files. Run `check_boundaries` when the project has boundary policies. Confirm new effects are owned by the intended shell and review relevant unresolved calls.
9. **Report the topology change.** State which files own direct effects, which functions remain core or became shell, what values/capabilities are injected, and any unresolved calls that still need manual review.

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
