# pi-edges

**Find and track side effects in ordinary TypeScript and JavaScript code.** pi-edges is a TypeScript/JavaScript effect detector: it identifies functions that perform observable work (such as network requests, filesystem access, database operations, process interaction, timers, logging and state mutation), follows local calls and workspace imports to show how that work propagates, and warns when an edit introduces a new effect.

Here, *effect* means a side effect or interaction with the outside world in the general programming-language sense. **pi-edges is not an Effect-TS detector and does not require Effect-TS.** It is intended for everyday TypeScript/JavaScript applications, whether they use React, Node.js, a functional style, Effect-TS, another library, or no particular framework. Effect-TS-specific execution patterns are one supported set of recognition rules, not the definition of an effect or the focus of the product.

It is a Pi coding-agent extension: the agent can ask where effects live, and the extension can point out when a change moves I/O or other runtime effects deeper into business logic.

Its primary job is to **help an agent understand the architecture before it changes code**. During planning, an agent should use a small, targeted analysis of the files involved to identify the functional core, the imperative shell, where effects and mutations originate, and how those effects reach the proposed change. That gives the agent enough context to choose the right seam without first exploring the whole repository or building a full dependency graph. Treat the resulting core/shell map as a working hypothesis: a clean result means no recognized effects were found in the analyzed scope, not that arbitrary behavior has been proven pure. Inspect unresolved calls and injected dependencies that could change the design decision.

## Install

```bash
pi install npm:pi-edges@latest
```

For local development:

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
pi -e ./src/index.ts
```

## Using pi-edges in pi

You do not have to do anything for the basics. Once installed:

- **The agent uses the tools itself.** `find_edges` before editing, then `trace_effect`, `impact_analysis` and `check_boundaries` as needed.
- **New effects are flagged automatically.** After an edit or shell command, the warning is appended to that tool's result for the agent.

To look for yourself, type `/edges` in pi's input box and press Enter. Type `/edges ` (with a space) to see the actions as completions.

| Command | Shows |
| --- | --- |
| `/edges` or `/edges overview` | How many files and effects, by category |
| `/edges report` | The overview plus up to 80 files with effects |
| `/edges file src/user.ts` | Each effect in one file, with function and line |
| `/edges check` | Violations of your boundary rules |
| `/edges refresh` | Re-indexes after changes made outside pi |
| `/edges baseline` | Accepts current violations, so `check` shows new ones separately |
| `/edges help` | This list |

Output appears as a notification in the conversation view.

A first session:

1. `/edges` to confirm the project was indexed.
2. `/edges report` to find the files that hold effects.
3. `/edges file <one of them>` to see which functions.
4. Ask the agent: "use find_edges on that file and suggest what to move to the edges."

A line such as `app.ts:1 run -> db.ts#save() [network/medium]` means: in `app.ts`, line 1, `run` reaches the network because it calls `save` in `db.ts`.

## When something goes wrong

pi-edges is advisory and never blocks your work. A failed hook is skipped, a failed tool returns an error result to the agent, and each distinct warning is shown once per session.

| Warning | Meaning | What to do |
| --- | --- | --- |
| `skipping <file>` | That file could not be analyzed; the rest of the project still is | Common for huge generated files; add them to `.gitignore` if untracked |
| `invalid project config` | `.pi/edges.json` does not match the schema, so no custom rules apply | Fix the field named in the message |
| `invalid boundary baseline` | All findings count as new | Run `/edges baseline` again |
| `ignoring invalid package manifest` | A `package.json` could not be read as a manifest | Check that it is valid JSON |
| `cache read/write failed` | Analysis still works, just slower | Delete `.pi/cache/edges` if it persists |

## Agent tools

`find_edges` gives targeted, per-file inspection. `trace_effect` follows one function's call path to the direct effect, including supported cross-file imports and workspace package links; pass the file and function name as shown by `find_edges`, with an optional category. `impact_analysis` does the reverse: it lists a function's direct and transitive callers with call-site lines, for statically resolved calls only. `check_boundaries` evaluates your boundary rules, and `export_graph` returns a Mermaid flowchart, as does the CLI's `graph` command.

## Standalone CLI and CI

The npm package also provides a standalone `pi-edges` executable, so projects can inspect effects and enforce boundary policies without starting Pi. Its CLI implementation uses Effect v4's typed CLI API (`effect/cli`); that is an implementation detail and does not mean the analyzer targets the Effect-TS programming model:

```bash
# Analyze selected files (or the whole indexed project)
pi-edges analyze src/domain/user.ts src/services/user.ts

# Check configured boundaries; exits 1 when new violations are found
pi-edges check

# Explicitly accept the current unsuppressed findings as the baseline
pi-edges baseline

# Export a Mermaid architecture diagram
pi-edges graph > architecture.mmd
```

Use `pi-edges check` in CI to prevent new boundary violations while allowing existing baseline findings and reasoned suppressions to remain visible.

## What it detects

The analyzer currently recognizes these effect categories:

| Category | Examples |
| --- | --- |
| `network` | `fetch`, HTTP/TLS/network modules, WebSocket constructors |
| `fs` | Node `fs` and `fs/promises` imports |
| `process` | process environment/exit, child processes, OS and worker APIs |
| `clock` | `Date.now()`, `performance.now()`, `new Date()` |
| `random` | `Math.random()`, crypto random APIs |
| `timer` | timers and scheduling APIs |
| `storage` | browser storage APIs |
| `dom` | browser document, navigator and location APIs |
| `console` | console access |
| `run` | Recognized Effect-TS execution boundaries such as `Effect.run*`, `ManagedRuntime` runs and `runMain` (library-specific recognition) |
| `mutation` | writes to parameters, module or closure state, imports and `this` outside a constructor; mutating your own locals is not reported |
| `unknown` | calls the syntactic analyzer cannot confidently classify |

Methods such as `sort`, `push`, `find` or `then` are resolved only when an annotation, literal or `new` shows that the receiver is a built-in type. Callers inherit writes to module state, imports and globals; writes to parameters, closure state and `this` are reported only on the function that does them. Writes through a local alias (`const u = arg.user; u.name = "x"`) are not detected.

`require()` and dynamic `import()` of a recognized module count the same as a static import.

### What counts as an effect?

An effect is behavior that interacts with or changes something outside a function's local computation. This applies to ordinary TypeScript/JavaScript; no effect system or special return type is required.

```ts
async function loadUser(id: string) {
  const response = await fetch(`/api/users/${id}`) // network effect
  return response.json()
}

function saveUser(user: User) {
  localStorage.setItem(user.id, JSON.stringify(user)) // storage effect
}

function calculateTotal(items: Item[]) {
  return items.reduce((sum, item) => sum + item.price, 0) // no recognized effect
}
```

The analyzer recognizes effectful APIs and imports, then propagates those effects through statically followed function calls. The examples above are representative, not an exhaustive definition: projects can add their own library and application-specific rules through the custom effect registry.

### Effect-TS execution boundaries (one supported integration)

The `run` category includes syntactic recognition for Effect-TS execution boundaries such as `Effect.run*` (for example `runPromise`, `runSync` and `runFork`), `run*` on a `ManagedRuntime`, and `runMain`. This is a library-specific adapter; it is not what pi-edges means by *effect* generally.

For Effect-TS programs, an Effect value describes work, so the edge is where it is run. Raw side effects in plain code are edges too, because they execute without any run:

```ts
const save = (id: string) => {
  console.log("saving", id) // ordinary console effect
  return Effect.log("saved") // Effect-TS description of work
}
```

Work inside a callback passed to `Effect`, `Stream`, `Sink`, `Channel` or `Layer` waits for a run, so it is not an edge. That includes `Console`, `Clock`, `Random`, `Effect.log*`, services, and raw calls such as `console.log` inside `Effect.gen`. A `run*` call nested there is still reported. Other Effect modules, such as `Array`, call back immediately and are analyzed as plain code.

Recognition of Effect-TS execution boundaries is syntactic: a `ManagedRuntime` is only recognized when it is created with `ManagedRuntime.make` in the same file, so an imported runtime may remain `unknown`. This integration does not change the general-purpose TypeScript/JavaScript scope of the detector.

Effects are propagated through local function calls, including recursive call graphs, relative named imports, barrel re-exports and supported workspace package entrypoints. Project-local modules are analyzed through those calls; custom registry rules are for imported modules that the analyzer cannot otherwise recognize.


### Module loading and process/stream behavior

Static imports, literal `require("...")` calls, and literal dynamic `import("...")` calls can contribute module-based effect recognition. A lexically shadowed `require` is not treated as Node's module loader. Process-related recognition includes supported process and child-process APIs, including recognized stream-related operations; it is still syntax- and API-pattern-based rather than a general model of arbitrary stream pipelines.

## When an agent should reach for it

Use pi-edges when the implementation decision could change **where observable behavior happens**. The first call should be a small scan of the likely files, not a repository-wide audit.

| Task | Why inspect first? |
| --- | --- |
| Add or change an API endpoint, HTTP client, database query, filesystem operation, or message publisher | Find the existing shell/adapter that owns the I/O and avoid introducing another effect owner. |
| Add authentication, persistence, caching, telemetry, background work, or process integration | See how the new external interaction should fit the existing call paths. |
| Refactor or move a service, repository, controller, hook, or domain function | Check direct effects and inherited effects before changing the boundary. |
| Fix a bug involving external state, time, randomness, or mutation | Trace the effect to its origin rather than treating the visible caller as the owner. |
| Change a shared function's purity or dependencies | Check its callers before changing its contract. |

Skip the scan for questions, docs-only changes, comments/formatting, and obviously isolated pure transformations where no effect boundary or call ownership is in question. If uncertain, a targeted find_edges call is the cheap first step.

### The agent workflow

1. Find the likely target files with ordinary code search; do not use pi-edges to discover the entire repository.
2. Call find_edges on those files and immediate collaborators **before choosing the design**.
3. Use trace_effect for one suspicious path or impact_analysis for one function whose callers affect the decision.
4. Implement at the existing effect boundary where possible; pass values or capabilities into core logic.
5. Re-run find_edges on changed files and check_boundaries when policies are configured. The extension also compares snapshots around supported file mutations and appends warnings for newly detected effects.

The agent should be able to answer: what effect is involved, where it originates, how it reaches the target, and which module should own it. A missing finding is not proof of purity; review unresolved calls that could change the design.

Run pi-edges **before implementation, during planning**, not only after a change has introduced an effect. Start with the files and functions relevant to the requested work and ask four questions:

1. **What is core?** Which functions transform inputs into outputs without performing effects?
2. **What is shell?** Which functions own I/O, state mutation, logging, clock/random access, process work, or other effects?
3. **Where is the seam?** Which calls introduce effects directly, and which functions inherit them through the call graph?
4. **Where should the change go?** Can the core receive a value or capability, or should orchestration and I/O stay in an existing shell module?

Use `find_edges` on the likely target files and their immediate collaborators. Follow a specific path with `trace_effect` or inspect callers with `impact_analysis` only when the initial result leaves an important uncertainty. Avoid repository-wide scans and full graph exports for routine planning. The goal is a quick architectural map sufficient to make a good implementation decision—not exhaustive discovery.

After implementation, re-run the same narrow analysis on changed files to check that new effects remain at the intended boundary. Treat unresolved calls as questions to inspect, not proof that code is pure.

## How to use it

The `find_edges` tool is available to the agent. Pass the source paths to inspect:

```json
{ "paths": ["src/users/service.ts", "src/users/controller.ts"] }
```

The extension also compares project snapshots around likely file mutations. If a change introduces a newly detected effect, it appends an advisory to the tool result, suggesting that the effect be moved to an outer layer and passed in.

The cache is stored under `.pi/cache/edges`, keyed by source content and analyzer version. Cache failures are non-fatal and reported to the console. Built-in single-file edits refresh only the changed source file; shell/patch operations and project manifest/config changes trigger a full re-index.

## Built-in library adapters

Built-in import rules cover common I/O clients without project configuration:

| Category | Packages |
| --- | --- |
| `network` | Axios, Got, Ky, node-fetch, cross-fetch, GraphQL Request, SuperAgent, Apollo Client, AWS SDK clients, Google Cloud clients |
| `storage` | Prisma Client, PostgreSQL drivers, MySQL drivers, MongoDB/Mongoose, Redis clients, SQLite drivers, Elasticsearch |

These are module-level heuristics: imported values from these packages are treated as effects. If a package exposes pure helpers alongside I/O clients, use a project-specific rule with an explicit `imports` allowlist or avoid broad custom rules.

## Custom effect registry

Projects can add library-specific effect rules in `.pi/edges.json`. This lets pi-edges recognize effects from application infrastructure and third-party packages without changing the extension source.

```json
{
  "effects": [
    {
      "module": "@prisma/client",
      "imports": ["PrismaClient"],
      "category": "storage"
    },
    {
      "module": "@aws-sdk/client-s3",
      "category": "network"
    },
    {
      "module": "my-app/infrastructure",
      "imports": ["EventBus"],
      "category": "storage"
    }
  ]
}
```

Each rule matches an exact module specifier. Omit `imports` to classify all value imports from that module; otherwise list the original exported names (before local aliases). Use `*` to classify a namespace import. Registry changes invalidate cached file facts automatically. Valid categories are `network`, `fs`, `process`, `clock`, `random`, `timer`, `storage`, `dom`, and `console`.

## Boundary policies

Add optional `boundaries` alongside `effects` in `.pi/edges.json` to express architectural rules:

```json
{
  "boundaries": [
    {
      "name": "domain-no-io",
      "include": ["src/domain/**"],
      "forbid": ["network", "fs", "process", "storage"],
      "severity": "warning",
      "message": "Domain logic should receive capabilities from outer layers."
    }
  ],
  "suppressions": [
    {
      "rule": "domain-no-io",
      "file": "src/domain/legacy-user.ts",
      "fn": "loadLegacy",
      "primitive": "fetch",
      "reason": "Temporary exception while migrating the legacy adapter."
    }
  ]
}
```

Patterns support `*`, `**`, and `?` against project-relative file paths. Each matching function/effect pair becomes a structured violation with its rule, severity, category and source line. Optional suppressions match exact rule/function/primitive/category values and a globbed file path; each requires a reason. Suppressed findings remain visible in reports and structured output, rather than disappearing silently. Use `/edges baseline` to save the current unsuppressed findings to `.pi/edges-baseline.json`; subsequent checks distinguish new findings from known baseline findings. The baseline is an explicit snapshot and is never updated automatically. Run `/edges check` or call the `check_boundaries` agent tool. Rules are advisory; this feature does not block edits or claim to prove architectural correctness. You can combine `effects` and `boundaries` in the same `.pi/edges.json` file.

## Confidence labels

Each detected edge carries a confidence label:

- `high` — a directly recognized built-in or configured effect primitive/import.
- `medium` — an effect propagated through a statically resolved local or cross-file call.
- `low` — an unresolved call represented as `unknown`.

These labels describe confidence in the analyzer's classification path, not runtime certainty or a proof of purity. They are included in `find_edges`, `trace_effect`, `impact_analysis`, and boundary violation details.

## What the analysis means

This is a **static TypeScript/JavaScript effect and architecture analyzer**, not a proof of purity or a security boundary. It is not specific to Effect-TS or any other framework.

- `unknown` means the analyzer could not resolve or classify a call; it does not mean the call is pure.
- The analyzer does not yet use TypeScript's full `TypeChecker`, so aliases, dynamic dispatch, dependency injection and complex symbol resolution can remain unresolved.
- Effect detection depends on recognized APIs and import patterns; unrecognized libraries may not be classified.
- Project indexing follows Git's tracked and non-ignored untracked files when run in a repository. Outside Git, it falls back to a directory walk.
- Mutation watching is best-effort. Built-in edit/write tools, shell mutations and conventional custom file-path tools are covered, but arbitrary external processes may change files without an event the extension can observe.

Treat warnings as prompts for architectural review, not automatic blockers.

## Development and validation

```bash
pnpm typecheck
pnpm build
pnpm test
npm pack --dry-run
```

CI checks type safety, the production build, the packaged Pi extension entrypoint, the compiled extension smoke test, the CLI help/analyze/check commands and the test suite.

## Design goal

The goal is to make the architecture visible to a coding agent: identify which functions perform effects, show where those effects propagate, and encourage business logic to depend on values and capabilities supplied by outer layers.
