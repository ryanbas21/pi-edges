---
name: edges-first-design
description: Plan a TypeScript or JavaScript change around existing effect edges. Use when implementing a feature, refactoring, fixing a bug, or adding behavior in TS/JS — the pi-edges tools are available and the task is code change, not a question, review, or diagram request.
---

# Edges-first design

Pi-edges treats every TS/JS function as either **core** (no side effects; takes values, returns values) or **shell** (performs effects: network, storage, clock, random, DOM, logging). Maintaining that split is what makes code testable and reasoning local. The tools below tell you which side of the split each function is on in *this* codebase so you don't guess.

**Trigger on implementation/refactor/fix prompts in TS/JS only.** Skip this workflow for questions, reviews, docs-only changes, and diagram requests.

## Workflow

1. **Scope the target files.** Identify the files you'll create or modify before touching them. If you don't know yet, use ordinary file/symbol search first — not `find_edges` over the repository.

2. **Run `find_edges` on only the files that own the change** and directly related files. Do **not** pass the repository root, a directory-wide glob, or an exploratory list of every plausible file. Read the design notes footer: it tells you which functions are effectful edges and which are candidates to keep pure by injecting values.

   The report is meant to answer a small design question, not summarize the entire codebase. Large file lists produce long reports that hide the seam; repository-wide analysis can also refresh substantial indexing work. Start narrow. Add one more file only when a specific unresolved edge calls for it.

   Use `trace_effect` and `impact_analysis` for **one function** at an uncertain seam, rather than bulk-scanning functions across the graph. `export_graph` resolves the **whole call graph**, so it is only for a requested human-facing diagram — never planning, scope discovery, or a large architecture readout.

3. **Classify each function.** Core takes values, returns values — no `Date.now`, no `fetch`, no `Math.random`, no DOM, no logger writes. Shell performs effects and may transform values in/out.

4. **Choose the seam.** For each new effect, either:
   - **Inject the value** — pass `now`, an id, a response, a logger in as an argument so the function stays core.
   - **Move the call** to an orchestrating shell module that gathers values then hands them to pure core.
   Pick whichever keeps more code core. The design notes' "pass `now` in to make it pure" hints point the right way.

5. **Implement.** Keep functions the design notes flagged as "no effects detected" exactly that pure.

6. **Re-run `find_edges`** on the changed files, then run `check_boundaries`. No new effect should land in a file the design notes marked as a pure/core candidate.

7. **Report** what changed in the effect topology: new edge file(s), any function that flipped from pure to effectful, any seam you moved.

## Worked example: token refresh in `oidc-client`

Suppose you need to refresh an OIDC token on a 401. You locate `token.utils.ts`, `client.store.ts`, `client.workflows.ts`. Before writing anything:

```
find_edges paths=["packages/oidc-client/src/token.utils.ts",
                  "packages/oidc-client/src/client.store.ts",
                  "packages/oidc-client/src/client.workflows.ts"]
```

Result (abridged):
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
  ...
Next: keep new effects in packages/oidc-client/src/client.workflows.ts; keep packages/oidc-client/src/token.utils.ts#isExpiryWithinThreshold pure by passing `now` in.
```

Now you know where the change belongs:

- Add `now: number` as a parameter to `isExpiryWithinThreshold`. Do **not** let it call `Date.now`.
- In `client.workflows.ts` (already network-effectful), add `refreshToken` that calls `/token` and writes back via `client.store.saveTokens` (already storage-effectful). None of these is a new edge — they reuse the existing ones.
- `client.workflows.ts` reads `Date.now()` itself at the orchestration layer and passes `now` into `isExpiryWithinThreshold`.

Re-run `find_edges` on those three files: the only change should be that `isExpiryWithinThreshold` no longer shows `[clock]`. That's the test for "I kept the core pure."

## Anti-patterns

- **Passing the repository root or a broad glob to `find_edges`.** First discover only the files you might edit, then call `find_edges` on that small set. One large graph is not a design plan; it is harder to inspect and hides the new-effect seam. Broaden the call only to answer a named uncertainty.
- **Treating analysis tools as repository exploration.** `trace_effect` and `impact_analysis` take one function for a known seam. `export_graph` is a full-project Mermaid artifact, not a compact map for planning.
- **Adding `Date.now()` directly in a function the notes flagged as pure.** Inject `now` instead.
- **Adding `fetch`/`axios` in a utility module because it's convenient.** Move it to a service or workflow file.
- **Trusting "no effects detected" as proof of purity.** Inspect any `[unknown]` entries manually before claiming purity.
- **Running `export_graph` for implementation planning.** That tool is for human-facing diagrams; the planning tools are `find_edges`, `trace_effect`, `impact_analysis`, `check_boundaries`.
