// Imperative shell: talks to pi. File and path access go through Effect services.
import { NodeServices, NodeCrypto } from "@effect/platform-node";
import { Cause, Effect, Exit, Layer, ManagedRuntime, Path, Schema, Semaphore } from "effect";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Category, newEdges, report } from "./core.js";
import { traceEffects } from "./trace.js";
import { impactAnalysis } from "./impact.js";
import { toMermaid } from "./diagram.js";
import { formatBoundaryViolations } from "./policy.js";
import type { Snapshot } from "./project.js";
import { designNotes, mutationAdvice } from "./design.js";
import { EdgeProject } from "./service.js";
import { attempt } from "./errors.js";
import { loggerLayer } from "./logger.js";

const Params = Schema.Struct({
  paths: Schema.Array(Schema.String).annotate({ description: "Files to analyze" }),
});
const TraceParams = Schema.Struct({
  file: Schema.String.annotate({ description: "Source file containing the function" }),
  fn: Schema.String.annotate({ description: "Function name as displayed by find_edges" }),
  category: Schema.optionalKey(Schema.Literals(Category)),
});
const ImpactParams = Schema.Struct({
  file: Schema.String.annotate({ description: "Source file containing the function" }),
  fn: Schema.String.annotate({ description: "Function name whose callers should be found" }),
});
const BoundaryParams = Schema.Struct({});

// Pi's built-in edit/write tools are obvious mutations. Shell tools are included
// because they can modify arbitrary files (patches, scripts, generators, git apply).
// Custom tools with a conventional path argument are included as well.
const mayMutate = (tool: string, input: unknown): boolean => {
  if (tool === "edit" || tool === "write" || tool === "powershell" || /patch/i.test(tool)) return true;
  if (tool === "bash") {
    const command = input && typeof input === "object" ? (input as Record<string, unknown>).command : undefined;
    // Only skip plainly read-only single commands. Compound/scripted/redirected
    // commands are watched conservatively because they can mutate the project.
    return typeof command !== "string" ||
      !/^(?:pwd|ls|cat|head|tail|rg|grep|git\s+(?:status|diff|log|show|branch|ls-files))(?:\s+[^;&|<>]*)?\s*$/.test(command.trim());
  }
  if (!input || typeof input !== "object") return false;
  const value = input as Record<string, unknown>;
  return typeof value.path === "string" && /\.(?:[cm]?[tj]sx?|json|ya?ml)$/.test(value.path);
};

const changedSourcePaths = (tool: string, input: unknown): string[] | undefined => {
  if (tool === "bash" || tool === "powershell" || /patch/i.test(tool)) return undefined;
  if (!input || typeof input !== "object") return undefined;
  const value = input as Record<string, unknown>;
  return typeof value.path === "string" ? [value.path] : undefined;
};

const reason = (cause: Cause.Cause<unknown>) => {
  const error = Cause.squash(cause);
  return error instanceof Error ? error.message : String(error);
};

const ACTIONS = [
  ["overview", "Counts of files and effects by category"],
  ["report", "Overview plus every file with effects"],
  ["file", "Effects in one file: /edges file <path>"],
  ["check", "Boundary rule violations"],
  ["refresh", "Re-index the project"],
  ["baseline", "Accept current violations as known"],
] as const;

const USAGE = ["Usage: /edges <action>", ...ACTIONS.map(([name, help]) => `  ${name.padEnd(9)} ${help}`)].join("\n");

export default function(pi: ExtensionAPI) {
  // pi owns the terminal, so warnings go through its UI and never to the console.
  let show: (message: string) => void = () => {};
  const shown = new Set<string>();
  const attach = (ctx: ExtensionContext) => {
    show = ctx.hasUI
      ? (message) => ctx.ui.notify(message, "warning")
      : (message) => { process.stderr.write(`${message}\n`); };
  };
  const warn = (message: string) => {
    if (shown.has(message)) return; // one bad config must not warn once per file
    shown.add(message);
    try { show(message); } catch { /* a stale UI must not turn a warning into a crash */ }
  };
  const runtime = ManagedRuntime.make(
    EdgeProject.layer.pipe(Layer.provideMerge(Layer.mergeAll(
      NodeServices.layer,
      NodeCrypto.layerDigest,
      loggerLayer(warn),
    ))),
  );
  type Services = ManagedRuntime.ManagedRuntime.Services<typeof runtime>;

  /** Hooks only advise: any failure is reported and pi carries on. */
  const advisory = <A, E>(operation: string, program: Effect.Effect<A, E, Services>): Promise<A | undefined> =>
    runtime.runPromiseExit(program.pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning(`[pi-edges] ${operation} failed: ${reason(cause)}`).pipe(Effect.as(undefined)),
      ),
    )).then((exit) => Exit.isSuccess(exit) ? exit.value : undefined);

  /** Tools return failures to the model as error results instead of rejecting. */
  const tool = <A, E>(operation: string, program: Effect.Effect<A, E, Services>, signal: AbortSignal | undefined) =>
    runtime.runPromiseExit(program, { signal }).then((exit) =>
      Exit.isSuccess(exit) ? exit.value : {
        content: [{ type: "text" as const, text: `pi-edges ${operation} failed: ${reason(exit.cause)}` }],
        details: {} as any,
        isError: true,
      },
    );

  // Reuse the latest indexed project as the next pre-mutation baseline. The
  // expensive full scan happens after a mutation, not both before and after it.
  const baselines = new Map<string, Snapshot>();
  let currentSnapshot: Snapshot | undefined;
  // Indexing is serialized: parallel tool calls and results see one ordered
  // sequence of snapshots, so nothing is warned about twice.
  const lock = Semaphore.makeUnsafe(1);

  /** Index the project now and remember the result. */
  const reindex = (cwd: string) =>
    EdgeProject.use((project) => project.index(cwd)).pipe(
      Effect.tap((snapshot) => Effect.sync(() => { currentSnapshot = snapshot; })),
    );
  /** The remembered snapshot, indexing only if there is none. */
  const cached = (cwd: string) =>
    Effect.suspend(() => currentSnapshot ? Effect.succeed(currentSnapshot) : reindex(cwd));
  /** A fresh snapshot for a tool call. Kept only when no mutation is in flight. */
  const forTool = (cwd: string) =>
    EdgeProject.use((project) => project.index(cwd)).pipe(
      Effect.tap((snapshot) => Effect.sync(() => { if (baselines.size === 0) currentSnapshot = snapshot; })),
    );

  pi.on("session_shutdown", () => {
    baselines.clear();
    currentSnapshot = undefined;
    show = () => {};
    return Effect.runPromiseExit(runtime.disposeEffect).then(() => undefined);
  });

  pi.on("session_start", (_event, ctx) => {
    attach(ctx);
    shown.clear();
    baselines.clear();
    currentSnapshot = undefined;
    // Not awaited, so session start is not blocked on indexing.
    void advisory("initial project index", lock.withPermit(reindex(ctx.cwd)));
  });

  pi.on("tool_call", (event, ctx) => {
    attach(ctx);
    return advisory(
      `pre-mutation snapshot for ${event.toolName}`,
      lock.withPermit(Effect.gen(function*() {
        if (!mayMutate(event.toolName, event.input)) return;
        // Not `cached`: a pre-mutation read must not overwrite a newer snapshot.
        const snapshot = currentSnapshot ?? (yield* (yield* EdgeProject).index(ctx.cwd));
        baselines.set(event.toolCallId, snapshot);
      })),
    );
  });

  pi.on("tool_result", (event, ctx) => {
    attach(ctx);
    return advisory(
      `post-mutation analysis for ${event.toolName}`,
      lock.withPermit(Effect.gen(function*() {
        if (!mayMutate(event.toolName, event.input)) return;
        const before = baselines.get(event.toolCallId);
        baselines.delete(event.toolCallId);
        if (!before) return;

        // Known single-file edits can refresh just that file. Shell/patch tools,
        // and project config/manifest changes fall back to a full project scan.
        // Even failed commands are checked because they may have partially written.
        const project = yield* EdgeProject;
        const paths = changedSourcePaths(event.toolName, event.input);
        const after = paths
          ? yield* project.refresh(ctx.cwd, before, paths)
          : yield* project.index(ctx.cwd);
        currentSnapshot = after;
        // Other calls in this parallel batch now compare against the latest
        // completed state, preventing the same new edge being reported twice.
        for (const id of baselines.keys()) baselines.set(id, after);

        const { edges: oldGraph } = yield* project.link(before);
        const { edges: newGraph } = yield* project.link(after);
        const path = yield* Path.Path;

        const added = [...newGraph].flatMap(([name, edges]) => {
          const fresh = newEdges(oldGraph.get(name) ?? [], edges)
            .filter((edge) => edge.category !== "unknown");
          return fresh.length ? [report(path.relative(ctx.cwd, name), fresh)] : [];
        });
        if (!added.length) return;

        const tainted = [...newGraph].flatMap(([name, edges]) => {
          const fresh = newEdges(oldGraph.get(name) ?? [], edges)
            .filter((edge) => edge.category !== "unknown");
          return fresh.length ? [path.relative(ctx.cwd, name)] : [];
        });

        const text = [
          "New side effects introduced:",
          ...added,
          "If these belong in business logic, move them to an outer layer and pass values in.",
          mutationAdvice(tainted),
        ].join("\n");
        return { content: [...event.content, { type: "text" as const, text }] };
      })),
    );
  });

  // tool_result is not guaranteed for blocked/pre-aborted calls. This event
  // always closes the lifecycle, so stale baselines cannot accumulate.
  pi.on("tool_execution_end", (event) => {
    baselines.delete(event.toolCallId);
  });

  pi.registerCommand("edges", {
    description: "Inspect the side-effect map: overview, report, file <path>, check, refresh, baseline, help",
    getArgumentCompletions: (prefix: string) => {
      const found = ACTIONS.filter(([name]) => name.startsWith(prefix));
      return found.length ? found.map(([name, description]) => ({ value: name, label: name, description })) : null;
    },
    handler: async (args, ctx) => {
      attach(ctx);
      const [action = "overview", ...rest] = args.trim().split(/\s+/).filter(Boolean);
      const exit = await runtime.runPromiseExit(
        Effect.gen(function*() {
          if (!ACTIONS.some(([name]) => name === action)) return USAGE;
          const path = yield* Path.Path;
          const project = yield* EdgeProject;
          if (action === "baseline") {
            const count = yield* project.acceptBaseline(ctx.cwd, yield* cached(ctx.cwd));
            return `Wrote ${count} known boundary findings to .pi/edges-baseline.json. Run /edges check to see only new findings.`;
          }

          if (action === "check") {
            const result = yield* project.check(ctx.cwd, yield* cached(ctx.cwd));
            return formatBoundaryViolations(result.newViolations, result.baselineViolations, result.suppressed, result.rulesChecked);
          }

          if (action === "refresh") {
            const snapshot = yield* reindex(ctx.cwd);
            return `Indexed ${snapshot.files.size} source files and ${snapshot.packages.length} workspace packages.`;
          }

          const snapshot = yield* cached(ctx.cwd);
          const { edges: graph } = yield* project.link(snapshot);

          if (action === "file") {
            const file = rest.join(" ");
            if (!file) return "Usage: /edges file <path>";
            const absolute = path.resolve(ctx.cwd, file);
            const edges = graph.get(absolute);
            if (!edges) return `${file}: not found in the current project index`;
            return edges.length ? report(path.relative(ctx.cwd, absolute), edges) : `${file}: no effects found`;
          }

          const files = [...graph.entries()].flatMap(([file, edges]) =>
            edges.length ? [{ file: path.relative(ctx.cwd, file), edges }] : [],
          );
          const categories = new Map<string, number>();
          let unknown = 0;
          let edgeCount = 0;
          for (const { edges } of files) for (const edge of edges) {
            edgeCount++;
            categories.set(edge.category, (categories.get(edge.category) ?? 0) + 1);
            if (edge.category === "unknown") unknown++;
          }
          const lines = [
            "pi-edges project overview",
            `Source files: ${snapshot.files.size}`,
            `Workspace packages: ${snapshot.packages.length}`,
            `Files with effects or unresolved calls: ${files.length}`,
            `Detected edges: ${edgeCount} (${unknown} unknown)`,
            "Categories:",
            ...[...categories.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([name, count]) => `  ${name}: ${count}`),
          ];
          if (action === "report") {
            lines.push("", "Effectful files:", ...files.slice(0, 80).map(({ file, edges }) =>
              `  ${file} (${edges.length} edges)`,
            ));
            if (files.length > 80) lines.push(`  ... and ${files.length - 80} more files`);
          }
          return lines.join("\n");
        }),
      );
      const output = Exit.isSuccess(exit) ? exit.value : `pi-edges /edges ${action} failed: ${reason(exit.cause)}`;
      // A notification, not a widget: pi truncates widgets after 10 lines.
      if (ctx.hasUI) ctx.ui.notify(output, Exit.isSuccess(exit) ? "info" : "error");
      else process.stdout.write(`${output}\n`);
    },
  });

  // Prompt contract: guidelines live on find_edges so that only the planning
  // tool advertises them, and they appear in the system prompt <rules> block.
  pi.registerTool({
    name: "find_edges",
    label: "Find edges",
    description:
      "Design context. Call before editing only the TS/JS files you expect to touch: lists which functions are effectful and which stay effect-free, so you can see where effects already live and place new ones at existing edges. Reports effects per function, including those inherited through local calls, relative imports and workspace packages. [unknown] marks calls that could not be resolved — missing edges do not prove purity. Do not pass the whole repository, directory-wide globs, or an exploration-sized file list: start with your target files and related files that own the change, and expand only when a named seam requires it.",
    promptSnippet: "Call before editing TS/JS to see which functions already perform effects and which stay effect-free, so new effects land at existing edges",
    promptGuidelines: [
      "Before implementing a feature or refactor in TS/JS, call find_edges on only the files you expect to edit to learn where effects (network, storage, clock, random, DOM, logging) already live, and decide where new effects go before writing code.",
      "Keep planning calls narrow and incremental, not repo-wide. Do not request a find_edges report for the whole repository or export_graph just to plan a change: large graphs bury the decision and consume context. If exploration is needed, find the target files first, then inspect those files.",
      "Use trace_effect and impact_analysis for one function or one uncertain seam, not as bulk scanners for every function in the graph. A small focused trace answers the design question without constructing a repository-sized report.",
      "Keep functions that find_edges reports as effect-free effect-free by passing values in (`now`, ids, responses) rather than calling out. Put new effects at the edge find_edges already shows.",
      "After editing, call find_edges again on only the changed files and check_boundaries to confirm no effect leaked into pure modules. Use trace_effect to prove a suspected path.",
      "Use export_graph only when the user asks for a Mermaid diagram; it is not part of implementation.",
    ],
    parameters: Schema.toJsonSchemaDocument(Params).schema,
    execute(_id, params, signal, _onUpdate, ctx) {
      const program = Effect.gen(function*() {
        const { paths } = yield* Schema.decodeUnknownEffect(Params)(params);
        const path = yield* Path.Path;
        const project = yield* EdgeProject;
        const { edges: graph } = yield* project.link(yield* forTool(ctx.cwd));
        const cwdSlash = `${ctx.cwd.replace(/\/$/, "")}/`;

        const relativeEdges = (absolute: string) => {
          const found = graph.get(absolute);
          if (!found) return undefined;
          return found.map((edge) => ({ ...edge, primitive: edge.primitive.replace(cwdSlash, "") }));
        };

        const lines = paths.map((file) => {
          const edges = relativeEdges(path.resolve(ctx.cwd, file));
          if (!edges) return `${file}: could not read, ignored, or not a source file under the project`;
          return edges.length ? report(file, edges) : `${file}: no effects found`;
        });

        const notes = designNotes(paths, (file) => relativeEdges(path.resolve(ctx.cwd, file)));
        const text = `${lines.join("\n")}\n\n${notes}`;

        return { content: [{ type: "text" as const, text }], details: {} };
      });
      attach(ctx);
      return tool("find_edges", program, signal);
    },
  });

  pi.registerTool({
    name: "trace_effect",
    label: "Trace effect",
    description: "Prove a suspected path for one function find_edges flagged: trace how that function reaches each detected side effect through local calls, relative imports, barrel exports and workspace packages. Use when a narrow file-scoped find_edges result is not enough to choose a seam; avoid repeated broad traces.",
    parameters: Schema.toJsonSchemaDocument(TraceParams).schema,
    execute(_id, params, signal, _onUpdate, ctx) {
      const program = Effect.gen(function*() {
        const { file, fn, category } = yield* Schema.decodeUnknownEffect(TraceParams)(params);
        const path = yield* Path.Path;
        const project = yield* EdgeProject;
        const { edges: graph } = yield* project.link(yield* forTool(ctx.cwd));
        const absolute = path.resolve(ctx.cwd, file);
        const traces = yield* attempt("tracing effects", () => traceEffects(graph, absolute, fn, category));
        if (!traces.length) {
          return {
            content: [{ type: "text" as const, text: `${file}#${fn}: no detected effect trace` }],
            details: { traces: [] },
          };
        }
        const formatPath = (step: { file: string; fn: string; line: number }) =>
          `${path.relative(ctx.cwd, step.file)}#${step.fn}:${step.line}`;
        const lines = traces.map((trace) =>
          `[${trace.category}/${trace.effect.confidence}] ${trace.steps.map(formatPath).join(" -> ")} -> ${trace.effect.primitive}:${trace.effect.line} (${trace.effect.confidence} confidence)`,
        );
        const text = [
          ...lines,
          "",
          "Design next step: run find_edges on the file containing the function to decide where the effect should live.",
        ].join("\n");
        return {
          content: [{ type: "text" as const, text }],
          details: { traces },
        };
      });
      attach(ctx);
      return tool("trace_effect", program, signal);
    },
  });


  pi.registerTool({
    name: "impact_analysis",
    label: "Impact analysis",
    description: "Verify a design decision before editing one function: find direct and transitive callers of that function across the project (resolved relative imports, barrel exports and workspace packages), so you know how many call sites a purity refactor will touch. Also reports the effects currently associated with the target.",
    parameters: Schema.toJsonSchemaDocument(ImpactParams).schema,
    execute(_id, params, signal, _onUpdate, ctx) {
      const program = Effect.gen(function*() {
        const { file, fn } = yield* Schema.decodeUnknownEffect(ImpactParams)(params);
        const path = yield* Path.Path;
        const project = yield* EdgeProject;
        const linked = yield* project.link(yield* forTool(ctx.cwd));
        const result = yield* attempt("finding callers", () => impactAnalysis(linked, path.resolve(ctx.cwd, file), fn));
        const target = `${path.relative(ctx.cwd, result.target.file)}#${result.target.fn}`;
        const effects = result.effects.length
          ? result.effects.map((edge) => `  ${edge.primitive} [${edge.category}/${edge.confidence}] line ${edge.line}`)
          : ["  none detected"];
        const callers = result.callers.length
          ? result.callers.map((caller) =>
              `  ${"  ".repeat(caller.depth - 1)}${path.relative(ctx.cwd, caller.file)}#${caller.fn} (depth ${caller.depth}, call lines ${caller.callSites.join(", ")})`,
            )
          : ["  none found"];
        const text = [
          `Impact analysis: ${target}`,
          "Detected effects:",
          ...effects,
          `Resolved callers (${result.callers.length}):`,
          ...callers,
          "Caller results include only statically resolved call sites.",
        ].join("\n");
        return {
          content: [{ type: "text" as const, text }],
          details: result,
        };
      });
      attach(ctx);
      return tool("impact_analysis", program, signal);
    },
  });

  pi.registerTool({
    name: "check_boundaries",
    label: "Check boundaries",
    description: "Post-edit enforcement. Run after edits: evaluate the project's configured architectural boundary rules and report functions whose detected effects violate those rules, plus the file to re-run find_edges on to pick the owning module.",
    parameters: Schema.toJsonSchemaDocument(BoundaryParams).schema,
    execute(_id, params, signal, _onUpdate, ctx) {
      const program = Effect.gen(function*() {
        yield* Schema.decodeUnknownEffect(BoundaryParams)(params);
        const project = yield* EdgeProject;
        const comparison = yield* project.check(ctx.cwd, yield* forTool(ctx.cwd));
        const formatted = formatBoundaryViolations(
          comparison.newViolations,
          comparison.baselineViolations,
          comparison.suppressed,
          comparison.rulesChecked,
        );
        // For each violation, surface the file the model should re-run
        // find_edges on to decide the owning module — the most common
        // response to a leak is "where do I move this to".
        const offenders = [...new Set(
          [...comparison.newViolations, ...comparison.baselineViolations].map((v) => v.file),
        )].sort();
        const footer = offenders.length
          ? [
              "",
              `Suggested owners (find_edges): run find_edges on ${offenders.join(", ")}.`,
              "Design next step: call find_edges on the named file(s) before retrying; move each effect to a shell module and pass the value in.",
            ]
          : ["", "No active boundary violations — pure core modules look clean."];
        return {
          content: [{ type: "text" as const, text: [formatted, ...footer].join("\n") }],
          details: {
            rulesChecked: comparison.rulesChecked,
            newViolations: comparison.newViolations,
            baselineViolations: comparison.baselineViolations,
            suppressed: comparison.suppressed,
          },
        };
      });
      attach(ctx);
      return tool("check_boundaries", program, signal);
    },
  });


  pi.registerTool({
    name: "export_graph",
    label: "Export architecture graph",
    description: "Human-facing artifact. Export the whole call graph and detected effect edges as a Mermaid flowchart — call this tool only when a diagram is requested, never for implementation planning or repository exploration. It renders a repository-wide graph and therefore grows with the project; prefer find_edges on only the target files when doing design work.",
    promptGuidelines: [
      "Use export_graph only for a requested human-facing Mermaid diagram of the whole call graph. Never use the full graph as implementation-planning output; use narrower file-scoped find_edges and single-function trace_effect or impact_analysis results instead.",
    ],
    parameters: Schema.toJsonSchemaDocument(Schema.Struct({})).schema,
    execute(_id, params, signal, _onUpdate, ctx) {
      const program = Effect.gen(function*() {
        yield* Schema.decodeUnknownEffect(Schema.Struct({}))(params);
        const project = yield* EdgeProject;
        const snapshot = yield* forTool(ctx.cwd);
        const linked = yield* project.link(snapshot);
        const mermaid = yield* attempt("drawing the graph", () => toMermaid(linked, ctx.cwd));
        return {
          content: [{ type: "text" as const, text: mermaid }],
          details: { format: "mermaid", sourceFiles: snapshot.files.size },
        };
      });
      attach(ctx);
      return tool("export_graph", program, signal);
    },
  });
}
