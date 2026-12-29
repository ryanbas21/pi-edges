# pi-edges

## 0.3.0

### Minor Changes

- [#31](https://github.com/ryanbas21/pi-edges/pull/31) [`c592e25`](https://github.com/ryanbas21/pi-edges/commit/c592e2559cdf113a0d4db92295a09422f7800208) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Reorder tool registrations and rewrite tool descriptions for when/why framing, so the planning tools (find_edges, trace_effect, impact_analysis, check_boundaries) advertise before export_graph. Add find_edges promptSnippet and promptGuidelines so the model sees "call before editing TS/JS" as a system-prompt rule. Append design notes to every find_edges result so the model is told which functions are pure/core candidates, where existing edges live, and what to keep pure. Add mutationAdvice to post-edit tool_result warnings, a "Design next step" footer to trace_effect, and a "Suggested owners" footer to check_boundaries so enforcement points back to the design step. Register before_agent_start to inject a one-line "run find_edges before designing the change" nudge only when the prompt looks like TS/JS implementation work. Bundle an edges-first-design skill (skills/edges-first-design/SKILL.md) that documents the full workflow with a worked oidc-client example.
  
  Guide models toward small, targeted analysis calls instead of repository-wide graph output. find_edges now explicitly asks for only target files (and direct dependencies of the change) rather than repository roots or broad globs. trace_effect and impact_analysis are framed as one-function tools for a named seam. export_graph is explicitly marked as a whole-call-graph diagrammer that should not be used for planning or exploration. The before_agent_start hook, prompt guidelines, and bundled skill follow the same narrow-then-iterate discipline.

## 0.2.0

### Minor Changes

- [#28](https://github.com/ryanbas21/pi-edges/pull/28) [`bbbf90e`](https://github.com/ryanbas21/pi-edges/commit/bbbf90e6f3aeab22e1364c49535e52f8cc7f4585) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Reorder tool registrations and rewrite tool descriptions for when/why framing, so the planning tools (find_edges, trace_effect, impact_analysis, check_boundaries) advertise before export_graph. Add find_edges promptSnippet and promptGuidelines so the model sees "call before editing TS/JS" as a system-prompt rule. Append design notes to every find_edges result so the model is told which functions are pure/core candidates, where existing edges live, and what to keep pure. Add mutationAdvice to post-edit tool_result warnings, a "Design next step" footer to trace_effect, and a "Suggested owners" footer to check_boundaries so enforcement points back to the design step. Register before_agent_start to inject a one-line "run find_edges before designing the change" nudge only when the prompt looks like TS/JS implementation work. Bundle an edges-first-design skill (skills/edges-first-design/SKILL.md) that documents the full workflow with a worked oidc-client example.

## 0.1.0

### Minor Changes

- [#10](https://github.com/ryanbas21/pi-edges/pull/10) [`fdb1dc4`](https://github.com/ryanbas21/pi-edges/commit/fdb1dc4c8794fc9d06c4bad2d84602ee35ae554c) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Support project-local custom effect rules in .pi/edges.json, including aliased named imports and automatic cache invalidation when the registry changes.

- [#10](https://github.com/ryanbas21/pi-edges/pull/10) [`fdb1dc4`](https://github.com/ryanbas21/pi-edges/commit/fdb1dc4c8794fc9d06c4bad2d84602ee35ae554c) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Add explicit boundary baselines with /edges baseline and report new findings separately from previously accepted violations.

- [#10](https://github.com/ryanbas21/pi-edges/pull/10) [`fdb1dc4`](https://github.com/ryanbas21/pi-edges/commit/fdb1dc4c8794fc9d06c4bad2d84602ee35ae554c) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Add project-configured architectural boundary policies, structured violation reporting, a check_boundaries agent tool, and /edges check.

- [#10](https://github.com/ryanbas21/pi-edges/pull/10) [`fdb1dc4`](https://github.com/ryanbas21/pi-edges/commit/fdb1dc4c8794fc9d06c4bad2d84602ee35ae554c) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Add built-in effect adapters for popular HTTP, cloud SDK, database, cache, and storage client packages.

- [#9](https://github.com/ryanbas21/pi-edges/pull/9) [`fd67d66`](https://github.com/ryanbas21/pi-edges/commit/fd67d66c856f89fd6b8db7503580b8c2b2e535da) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Add an interactive /edges command for project overview, effectful-file reports, per-file inspection, and explicit index refresh.

- [#10](https://github.com/ryanbas21/pi-edges/pull/10) [`fdb1dc4`](https://github.com/ryanbas21/pi-edges/commit/fdb1dc4c8794fc9d06c4bad2d84602ee35ae554c) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Add Mermaid architecture graph export through the export_graph agent tool and pi-edges graph CLI command.

- [#10](https://github.com/ryanbas21/pi-edges/pull/10) [`fdb1dc4`](https://github.com/ryanbas21/pi-edges/commit/fdb1dc4c8794fc9d06c4bad2d84602ee35ae554c) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Publish a standalone pi-edges CLI with analyze, check, and baseline commands, including non-zero CI status for new boundary violations.

- [#10](https://github.com/ryanbas21/pi-edges/pull/10) [`fdb1dc4`](https://github.com/ryanbas21/pi-edges/commit/fdb1dc4c8794fc9d06c4bad2d84602ee35ae554c) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Add the trace_effect agent tool to reconstruct call paths from a selected function to detected side-effect primitives.

- [#10](https://github.com/ryanbas21/pi-edges/pull/10) [`fdb1dc4`](https://github.com/ryanbas21/pi-edges/commit/fdb1dc4c8794fc9d06c4bad2d84602ee35ae554c) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Add the impact_analysis tool to find direct and transitive statically resolved callers of a function, with call-site locations and its detected effects.

- [#10](https://github.com/ryanbas21/pi-edges/pull/10) [`fdb1dc4`](https://github.com/ryanbas21/pi-edges/commit/fdb1dc4c8794fc9d06c4bad2d84602ee35ae554c) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Annotate effect edges with high/medium/low confidence based on direct recognition, propagated calls, or unresolved calls, and expose the label in reports and tools.

### Patch Changes

- [#8](https://github.com/ryanbas21/pi-edges/pull/8) [`e4b62dd`](https://github.com/ryanbas21/pi-edges/commit/e4b62dd0a8d79147dcf15054e17e82b3f934685c) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Watch shell and custom file mutations, compare project snapshots safely across concurrent tool calls, handle partial failures, and clean up interception state when tool execution ends.

- [#10](https://github.com/ryanbas21/pi-edges/pull/10) [`fdb1dc4`](https://github.com/ryanbas21/pi-edges/commit/fdb1dc4c8794fc9d06c4bad2d84602ee35ae554c) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Support reasoned, narrowly-scoped boundary suppressions while keeping suppressed findings visible in reports.

- [#8](https://github.com/ryanbas21/pi-edges/pull/8) [`e4b62dd`](https://github.com/ryanbas21/pi-edges/commit/e4b62dd0a8d79147dcf15054e17e82b3f934685c) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Improve syntactic effect recognition for shadowed globals, browser globals, namespace imports, timers, crypto, operating-system APIs, and browser network constructors.

- [#8](https://github.com/ryanbas21/pi-edges/pull/8) [`e4b62dd`](https://github.com/ryanbas21/pi-edges/commit/e4b62dd0a8d79147dcf15054e17e82b3f934685c) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Reuse session project snapshots as mutation baselines to avoid redundant full-project scans, and refresh the snapshot after completed mutations.

- [#8](https://github.com/ryanbas21/pi-edges/pull/8) [`e4b62dd`](https://github.com/ryanbas21/pi-edges/commit/e4b62dd0a8d79147dcf15054e17e82b3f934685c) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Make cache, package-manifest, analyzer, and lifecycle failures observable while preserving graceful fallback behavior.

- [#8](https://github.com/ryanbas21/pi-edges/pull/8) [`e4b62dd`](https://github.com/ryanbas21/pi-edges/commit/e4b62dd0a8d79147dcf15054e17e82b3f934685c) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Ship the compiled Pi extension entrypoint, exclude test output from the published package, and verify the npm tarball contents in CI.

- [#8](https://github.com/ryanbas21/pi-edges/pull/8) [`e4b62dd`](https://github.com/ryanbas21/pi-edges/commit/e4b62dd0a8d79147dcf15054e17e82b3f934685c) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Document the current effect categories, agent workflow, mutation warnings, cache behavior, limitations, and development validation steps.

- [#10](https://github.com/ryanbas21/pi-edges/pull/10) [`fdb1dc4`](https://github.com/ryanbas21/pi-edges/commit/fdb1dc4c8794fc9d06c4bad2d84602ee35ae554c) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Incrementally refresh known single-file mutations while retaining full project rescans for shell, patch, manifest and analyzer-config changes.

- [#10](https://github.com/ryanbas21/pi-edges/pull/10) [`fdb1dc4`](https://github.com/ryanbas21/pi-edges/commit/fdb1dc4c8794fc9d06c4bad2d84602ee35ae554c) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Treat an absent persistent cache entry as a normal cache miss instead of logging it as a cache read failure.

- [#8](https://github.com/ryanbas21/pi-edges/pull/8) [`e4b62dd`](https://github.com/ryanbas21/pi-edges/commit/e4b62dd0a8d79147dcf15054e17e82b3f934685c) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Harden the Pi mutation interception lifecycle, partial-failure analysis, analyzer classification, cache diagnostics, and production packaging.

- [#10](https://github.com/ryanbas21/pi-edges/pull/10) [`fdb1dc4`](https://github.com/ryanbas21/pi-edges/commit/fdb1dc4c8794fc9d06c4bad2d84602ee35ae554c) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Display /edges command results in a persistent Pi widget above the editor and add /edges clear to dismiss it.

- [#10](https://github.com/ryanbas21/pi-edges/pull/10) [`fdb1dc4`](https://github.com/ryanbas21/pi-edges/commit/fdb1dc4c8794fc9d06c4bad2d84602ee35ae554c) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Make analyzer-version hashing work from both source checkouts and compiled npm packages, and smoke-test the compiled extension against a real project file in CI.

## 0.0.0

### Patch Changes

- [#1](https://github.com/ryanbas21/pi-edges/pull/1) [`5a14e37`](https://github.com/ryanbas21/pi-edges/commit/5a14e37eb8fc494ebb94dddbc2f83ea3aba93a6b) Thanks [@ryanbas21](https://github.com/ryanbas21)! - initial-alpha
