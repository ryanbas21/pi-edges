# pi-edges

**Keep side effects at the edges of your TypeScript/JavaScript codebase.** pi-edges maps effects to functions, follows local calls and workspace imports, and warns when an edit introduces a new effect.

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

## Standalone CLI and CI

The npm package also provides a `pi-edges` executable, implemented with Effect v4's typed CLI API from `effect/cli`, so projects can inspect effects and enforce boundary policies without starting Pi:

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
| `unknown` | calls the syntactic analyzer cannot confidently classify |

`require()` and dynamic `import()` of a recognized module count the same as a static import.

In Effect code, `Console`, `Effect.log*`, `Effect.sleep`, `Clock`, `DateTime.now`, `Random` and `HttpClient` requests are effects, and so is asking for the `FileSystem`, `ChildProcessSpawner`, `Stdio`, `Terminal`, `HttpClient` or `KeyValueStore` service. Calls on your own services, and on a service received as a parameter, are still `unknown`.

Effects are propagated through local function calls, including recursive call graphs, relative named imports, barrel re-exports and supported workspace package entrypoints.


### Effect library recognition details

Effect-library recognition is based on imported module names and syntax, not inferred runtime types. Namespace imports from the root `effect` package are supported (for example, `import * as Effect from "effect"`). The analyzer recognizes selected effect-producing members, including `Effect.sleep`, `Effect.log*`, the listed `Console` logging operations, `Random` generation/shuffle operations, clock operations, and HTTP client request operations. Configuration and layer members such as `Console.layer`, `Console.withConsole`, `Random.layer`, and `Random.withSeed` are not treated as effects merely because they belong to those namespaces.

For Effect services, a tag reference alone is not evidence of acquisition. The analyzer recognizes supported service-acquisition forms, including yielded service tags and service tags piped into an Effect before yielding. Supported service capabilities include filesystem, child-process/stdio, terminal, HTTP client, and key-value storage services. Calls through arbitrary service values or custom service APIs are not inferred as effects unless another recognized rule applies.

### Module loading and process/stream behavior

Static imports, literal `require("...")` calls, and literal dynamic `import("...")` calls can contribute module-based effect recognition. A lexically shadowed `require` is not treated as Node's module loader. Process-related recognition includes supported process and child-process APIs, including recognized stream-related operations; it is still syntax- and API-pattern-based rather than a general model of arbitrary stream pipelines.

## How an agent should use it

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

## Interactive commands

Use `/edges` inside Pi. Results appear in a persistent widget above the editor, so overview and file reports stay visible while you work:

- `/edges` or `/edges overview` — summarize indexed files, effect categories and unresolved calls.
- `/edges report` — list files that contain effects or unresolved calls.
- `/edges file src/path.ts` — show the effect edges for one source file.
- `/edges refresh` — rebuild the project snapshot after external changes.
- `/edges check` — evaluate configured architecture boundary rules, showing new, known-baseline, and suppressed findings.
- `/edges baseline` — accept the current unsuppressed boundary findings as the project's baseline.
- `/edges clear` — clear the persistent effect-map widget.

The `export_graph` tool returns a Mermaid flowchart of resolved call relationships and terminal effect edges. The CLI's `graph` command writes the same diagram to stdout, so it can be saved as a `.mmd` file and rendered by Mermaid-compatible tools.

The `find_edges` tool remains available to the agent for targeted, model-driven inspection. The `trace_effect` tool follows a selected function's call path to the direct effect, including supported cross-file imports and workspace package links. Pass the file and function name as shown by `find_edges`; an optional category narrows the result. The `impact_analysis` tool performs the reverse query: it lists direct and transitive callers of a function, with call-site lines and the effects currently associated with the target. Only statically resolved call sites are included.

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

This is a **static, syntactic architecture aid**, not a proof of purity or a security boundary.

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
