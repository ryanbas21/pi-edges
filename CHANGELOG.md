# pi-edges

## 0.6.2

### Patch Changes

- [#108](https://github.com/ryanbas21/pi-edges/pull/108) [`b44925c`](https://github.com/ryanbas21/pi-edges/commit/b44925c43311f62ded8344e3e2882982d65710d3) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Detect mutations through simple local aliases of externally-owned values.

- [#110](https://github.com/ryanbas21/pi-edges/pull/110) [`3d4ed53`](https://github.com/ryanbas21/pi-edges/commit/3d4ed53a23ae5578ff80b637ca99dd552f34d584) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Report newly introduced effects as architectural changes with caller impact and actionable injection guidance.

- [#111](https://github.com/ryanbas21/pi-edges/pull/111) [`87940b0`](https://github.com/ryanbas21/pi-edges/commit/87940b016482814c273a2d15e90e5582917a5d71) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Report indexed scope, unavailable requested files, and unresolved calls/imports in targeted analysis output.

- [#114](https://github.com/ryanbas21/pi-edges/pull/114) [`126353a`](https://github.com/ryanbas21/pi-edges/commit/126353afe6885f4f720a8333c78f33ae3e3bd63a) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Explain unresolved calls and import-resolution failures in agent-facing analysis output, with concrete next steps and explicit unknown-behavior caveats.

## 0.6.1

### Patch Changes

- [#102](https://github.com/ryanbas21/pi-edges/pull/102) [`42b299e`](https://github.com/ryanbas21/pi-edges/commit/42b299e3a55c16aa0d6f3d9227fd4bf084d92df0) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Import Effect modules directly (`effect/Effect`) instead of through barrel files, so loading the extension evaluates fewer modules.

- [#103](https://github.com/ryanbas21/pi-edges/pull/103) [`de94967`](https://github.com/ryanbas21/pi-edges/commit/de9496791992c04fee6c4b2cb7b4a38b9509784b) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Ship compiled JavaScript only. pi now loads `dist/src/index.js`, and the npm package no longer includes the TypeScript sources. Git installs build on install through `prepare`.

## 0.6.0

### Minor Changes

- [#101](https://github.com/ryanbas21/pi-edges/pull/101) [`790f69d`](https://github.com/ryanbas21/pi-edges/commit/790f69d61ff65d82b2189e5efa4390455efedb80) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Report writes to state a function did not create (parameters, module and closure state, imports, `this`) in a new `mutation` category. Resolve built-in methods such as `find`, `then` and `getTime` when syntax shows the receiver's type, instead of reporting them as `unknown`.
  
  Generated `utilities` and `interfaces` rules now forbid `mutation`. Run `pi-edges baseline` again if you have one.

- [#99](https://github.com/ryanbas21/pi-edges/pull/99) [`0d3bbb3`](https://github.com/ryanbas21/pi-edges/commit/0d3bbb3326b2c0495bb70f5df1ae6791aad4b579) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Edges in Effect code are now where an Effect is run: `Effect.run*`, `ManagedRuntime` runs and `runMain`, reported in the new `run` category. Work deferred inside `Effect`, `Stream`, `Sink`, `Channel` or `Layer` callbacks, including `Console`, `Clock`, `Random` and service use, is no longer reported.
  
  Also report effects that previously came back clean: ambient functions passed as values (`xs.map(fetch)`), destructured globals (`const { env } = process`) and string element access (`process["env"]`).
  
  Run `pi-edges baseline` again if you have one, and update any boundary rules that relied on the old Effect findings.

## 0.5.4

### Patch Changes

- [#89](https://github.com/ryanbas21/pi-edges/pull/89) [`f67905e`](https://github.com/ryanbas21/pi-edges/commit/f67905e0d619ad24a60b3cfa587e5adef1c86399) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Resolve calls through default imports and named default exports using explicit module-fact variants.

- [#95](https://github.com/ryanbas21/pi-edges/pull/95) [`7264997`](https://github.com/ryanbas21/pi-edges/commit/7264997c5df4ec0efb5169c216a051a9bdfcbf0c) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Derive normalized project configuration and persisted boundary baseline types from Effect schemas.

- [#96](https://github.com/ryanbas21/pi-edges/pull/96) [`b26f77c`](https://github.com/ryanbas21/pi-edges/commit/b26f77c8a839b0bb7de1f6f814a6f4836074b5d5) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Parse package manifest exports into a recursive schema-backed value instead of unknown.

- [#94](https://github.com/ryanbas21/pi-edges/pull/94) [`fab017b`](https://github.com/ryanbas21/pi-edges/commit/fab017b1341af9742df2602d1970e5da22cdcef6) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Enforce non-empty branded semantic identities at schema decoding boundaries.

- [#97](https://github.com/ryanbas21/pi-edges/pull/97) [`454c0c4`](https://github.com/ryanbas21/pi-edges/commit/454c0c44ebf5947788479133ecbbf912c151f198) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Derive analyzer edge and durable cache fact types from shared Effect schemas.

- [#90](https://github.com/ryanbas21/pi-edges/pull/90) [`26813b4`](https://github.com/ryanbas21/pi-edges/commit/26813b4d1c2daf8c337d9b3e1d3cb56906ea67cd) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Replace unchecked branded-identity casts with Schema-backed constructors for binding names, module specifiers, file paths, and function names.

- [#88](https://github.com/ryanbas21/pi-edges/pull/88) [`deb8ca6`](https://github.com/ryanbas21/pi-edges/commit/deb8ca6fb507006f2902c924e3211b302d57a17c) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Represent namespace imports as a distinct schema-backed module fact instead of a sentinel imported name, and reuse the same import/export schemas when decoding the cache.

- [#93](https://github.com/ryanbas21/pi-edges/pull/93) [`cef0b09`](https://github.com/ryanbas21/pi-edges/commit/cef0b09bbf846e50bac58765800fe8eed0a3148b) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Parse module import/export facts through Effect Schema, preserve branded semantic identities, and model default re-export names explicitly.

## 0.5.3

### Patch Changes

- [#80](https://github.com/ryanbas21/pi-edges/pull/80) [`ab805d7`](https://github.com/ryanbas21/pi-edges/commit/ab805d7ef5b53f263c23a8e587a9ac9baafba29d) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Stop generating project-file registry entries and rely on call-graph propagation; exclude test sources from init suggestions and report the package version in the CLI.

- [#85](https://github.com/ryanbas21/pi-edges/pull/85) [`17f04c8`](https://github.com/ryanbas21/pi-edges/commit/17f04c848ff74fd40014c576720ec4dce34efa1d) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Resolve calls through namespace imports across project modules, including re-exports.

## 0.5.2

### Patch Changes

- [#74](https://github.com/ryanbas21/pi-edges/pull/74) [`9daf992`](https://github.com/ryanbas21/pi-edges/commit/9daf9929ff92c9e64779069bfbcb41fbc883d6c2) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Decode lexical binding facts into explicit semantic outcomes and brand module specifiers at the TypeScript syntax boundary.

- [#75](https://github.com/ryanbas21/pi-edges/pull/75) [`b42736f`](https://github.com/ryanbas21/pi-edges/commit/b42736f94618da9cf4cb59972e448e26917088bf) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Decode cache records into explicit hit, miss, and corrupt outcomes without unchecked type assertions.

- [#77](https://github.com/ryanbas21/pi-edges/pull/77) [`2a1c85d`](https://github.com/ryanbas21/pi-edges/commit/2a1c85d213ebc5d4b45db5531fd6c05d6017dbe2) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Organize implementation modules by named concepts while preserving compatibility entry points.

- [#71](https://github.com/ryanbas21/pi-edges/pull/71) [`379110d`](https://github.com/ryanbas21/pi-edges/commit/379110d1ee1fad2fb0a3c6a783ff2eb754cceecb) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Decode project configuration into explicit valid, missing, and invalid states; model imports and exports as tagged syntax facts; expose resolved, missing, ambiguous, and cyclic import outcomes; and carry enriched function and file identities through analysis.

- [#68](https://github.com/ryanbas21/pi-edges/pull/68) [`f6cca94`](https://github.com/ryanbas21/pi-edges/commit/f6cca94dda259366d67b77bbeb3da74f93fdc144) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Refactor design guidance around an immutable enriched effect model and preserve multiple injection opportunities.

- [#67](https://github.com/ryanbas21/pi-edges/pull/67) [`d89b315`](https://github.com/ryanbas21/pi-edges/commit/d89b315821c445b2ec6aa1f8444096efc2046d43) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Infer every distinct I/O category in wrapper files from TypeScript syntax, and ignore comment/string-only matches. Detection facts retain primitive and source location for future analysis stages.

- [#73](https://github.com/ryanbas21/pi-edges/pull/73) [`14554c9`](https://github.com/ryanbas21/pi-edges/commit/14554c9439c4da485e7e5ade064a2905cd09796f) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Centralize edge-variant formatting in the edge domain and keep finding construction as a simple projection.

- [#69](https://github.com/ryanbas21/pi-edges/pull/69) [`5056504`](https://github.com/ryanbas21/pi-edges/commit/50565047e2de170960f314d2508934448261fdbe) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Tighten command and diagram types by parsing supported settings and reusing existing effect-domain unions.

## 0.5.1

### Patch Changes

- [#65](https://github.com/ryanbas21/pi-edges/pull/65) [`a51c329`](https://github.com/ryanbas21/pi-edges/commit/a51c32964f07165308fef2f489bbf77a17f3820f) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Cache rework from iteration feedback on [#62](https://github.com/ryanbas21/pi-edges/issues/62):
  
  - Cache keys hash only the `effects` registry, so tuning boundary rules or suppressions no longer re-analyzes every file.
  - `makeCache` now exposes `beginIndex(cwd)`: the project config and analyzer version are read once per indexing pass instead of once per file, and the analyzer version is recomputed per pass (previously memoized for the process), so editing pi-edges itself takes effect on the next reindex in a live session.
  - Full indexes prune orphaned on-disk cache entries for deleted or renamed files.

## 0.5.0

### Minor Changes

- [#63](https://github.com/ryanbas21/pi-edges/pull/63) [`1e0f8da`](https://github.com/ryanbas21/pi-edges/commit/1e0f8da94929fcb09574aa520f2235079b88ca4c) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Generate initial configuration instead of silently passing with zero rules (issue [#62](https://github.com/ryanbas21/pi-edges/issues/62) addendum).
  
  - `pi-edges init` / `/edges init` scan the project and write `.pi/edges.json`: boundary rules inferred from filename conventions (`*.utilities`, `*.interfaces`, `*.store`, `*.config`), registry entries for I/O wrappers detected in the project's own sources, no seeded baseline or suppressions, plus .gitignore advice for compiler emit. The summary of inferred conventions is printed for review before enforcement.
  - First-use prompt: `check_boundaries` and `/edges check` without a config ask (via `ctx.ui.confirm` + `select`) to generate, run once in advisory mode, or never ask again for this project (`enabled: false` marker, reset by deleting the file). Headless calls print the remediation once instead of fabricating interactivity.
  - Declines report recognized effects labelled advisory — never a "clean" verdict; unconfigured checks say "no rules configured" rather than `0 new ... across 0 rules`.
  - `pi-edges check` with no project config refuses with exit code 2 and remediation text.
  - `/edges config skip` persists the per-project opt-out.

## 0.4.2

### Patch Changes

- [#58](https://github.com/ryanbas21/pi-edges/pull/58) [`ea1be1e`](https://github.com/ryanbas21/pi-edges/commit/ea1be1e76cf939f22aea28800832f5bc8eb7d1bb) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Fix install and startup failures: load `@effect/platform-node` by subpath so `redis` is not required, pin it to the matching `effect` version, and load the extension from source so git installs work without a build.

- [#60](https://github.com/ryanbas21/pi-edges/pull/60) [`9747485`](https://github.com/ryanbas21/pi-edges/commit/9747485718f188a1280148ad54b35d46fb3f2a90) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Fix git installs failing with `ESTRICTALLOWSCRIPTS` on newer npm by denying the `protobufjs` install script.

## 0.4.1

### Patch Changes

- [#49](https://github.com/ryanbas21/pi-edges/pull/49) [`a798087`](https://github.com/ryanbas21/pi-edges/commit/a7980874c3a180b878663107232fd2b3e5beabc7) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Parse instead of validate: edges and function ids are structured types. Fixes missed effects in paths containing `#`, mis-split private methods, and absolute paths in baselines. Re-run `pi-edges baseline` if yours has cross-file entries. An `effects` rule with category `unknown` is now rejected.

- [#48](https://github.com/ryanbas21/pi-edges/pull/48) [`ecc6d0b`](https://github.com/ryanbas21/pi-edges/commit/ecc6d0bd02d5c89f9bb065c478f0b7e0ac2efdeb) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Stop writing over pi's input box, and never reject into pi: failures are typed Effect errors, warnings go through pi's notifications, and one unparseable file no longer fails the index or blocks tools. `/edges` output is no longer truncated, gains `help` and completions, and `clear` is gone. CLI warnings now go to stderr.

## 0.4.0

### Minor Changes

- [#44](https://github.com/ryanbas21/pi-edges/pull/44) [`d48a6f0`](https://github.com/ryanbas21/pi-edges/commit/d48a6f06c27b556f1f6ffa8d7174e9c0d4762a1b) Thanks [@ryanbas21](https://github.com/ryanbas21)! - See side effects in Effect code: `Console`, `Effect.log*`, `Effect.sleep`, `Clock`, `DateTime.now`, `Random`, `HttpClient` requests, and the `FileSystem`, `ChildProcessSpawner`, `Stdio`, `Terminal`, `HttpClient` and `KeyValueStore` services. Calls on the `Path` service are no longer reported as unresolved.

### Patch Changes

- [#43](https://github.com/ryanbas21/pi-edges/pull/43) [`27755fc`](https://github.com/ryanbas21/pi-edges/commit/27755fcee7ff036611dc167a428f819209535fd7) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Detect effects reached through `require()` and dynamic `import()`, `process.stdout`/`stderr`/`stdin`, and `process.cwd`/`chdir`/`argv`/`kill`/`exitCode`.

- [#40](https://github.com/ryanbas21/pi-edges/pull/40) [`1c9bf2e`](https://github.com/ryanbas21/pi-edges/commit/1c9bf2e657edb4ce7145dca4cdc3e690d3d4d1d5) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Stop appending a nudge to the system prompt on turns that look like implementation work, which changed the prompt between turns and likely defeated prompt caching. The same guidance is already in `find_edges`' static prompt guidelines.

- [#37](https://github.com/ryanbas21/pi-edges/pull/37) [`78bffda`](https://github.com/ryanbas21/pi-edges/commit/78bffda3f3707a15c57539b3d9ef18328c77c696) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Fix inaccurate design notes. `new Date()` and same-file inherited effects are now described correctly, callers are no longer told to inject values they never read, and files with unresolved calls are reported as "purity unknown" instead of pure.

- [#42](https://github.com/ryanbas21/pi-edges/pull/42) [`98522aa`](https://github.com/ryanbas21/pi-edges/commit/98522aaa3b8cd358453bff08a55e9e0fab07f563) Thanks [@ryanbas21](https://github.com/ryanbas21)! - Keep the constructor flag in cached facts, and stop losing effects through `new` on imported functions and on constructors that only call helpers.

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
