// Imperative shell: talks to pi. File and path access go through Effect services.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Cause, Effect, Exit, Layer, ManagedRuntime, Path, Schema, Semaphore } from "effect";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { newEdges, report } from "./core.js";
import { Category, type Edge, toFinding } from "./edge.js";
import { ACTIONS, parseEdgesCommand } from "./command.js";
import { parseMutation } from "./mutation.js";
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

const reason = (cause: Cause.Cause<unknown>) => {
  const error = Cause.squash(cause);
  return error instanceof Error ? error.message : String(error);
};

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
        if (parseMutation(event.toolName, event.input)._tag === "None") return;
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
        const mutation = parseMutation(event.toolName, event.input);
        if (mutation._tag === "None") return;
        const before = baselines.get(event.toolCallId);
        baselines.delete(event.toolCallId);
        if (!before) return;

        // Known single-file edits can refresh just that file. Shell/patch tools,
        // and project config/manifest changes fall back to a full project scan.
        // Even failed commands are checked because they may have partially written.
        const project = yield* EdgeProject;
        const after = mutation._tag === "Files"
          ? yield* project.refresh(ctx.cwd, before, mutation.paths)
          : yield* project.index(ctx.cwd);
        currentSnapshot = after;
        // Other calls in this parallel batch now compare against the latest
        // completed state, preventing the same new edge being reported twice.
        for (const id of baselines.keys()) baselines.set(id, after);

        const { edges: oldGraph } = yield* project.link(before);
        const { edges: newGraph } = yield* project.link(after);
        const path = yield* Path.Path;

        const relative = (file: string) => path.relative(ctx.cwd, file);
        const findings = (file: string, edges: ReadonlyArray<Edge>) => edges.map((e) => toFinding(e, file, relative));
        const changed = [...newGraph].flatMap(([name, edges]) => {
          const fresh = newEdges(findings(name, oldGraph.get(name) ?? []), findings(name, edges))
            .filter((edge) => edge.category !== "unknown");
          return fresh.length ? [{ file: relative(name), fresh }] : [];
        });
        if (!changed.length) return;
        const added = changed.map(({ file, fresh }) => report(file, fresh));
        const tainted = changed.map(({ file }) => file);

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
      const command = parseEdgesCommand(args);
      const exit = await runtime.runPromiseExit(
        Effect.gen(function*() {
          if (command._tag === "usage") return command.message;
          const path = yield* Path.Path;
          const project = yield* EdgeProject;
          if (command._tag === "baseline") {
            const count = yield* project.acceptBaseline(ctx.cwd, yield* cached(ctx.cwd));
            return `Wrote ${count} known boundary findings to .pi/edges-baseline.json. Run /edges check to see only new findings.`;
          }

          if (command._tag === "check") {
            const result = yield* project.check(ctx.cwd, yield* cached(ctx.cwd));
            return formatBoundaryViolations(result.newViolations, result.baselineViolations, result.suppressed, result.rulesChecked);
          }

          if (command._tag === "refresh") {
            const snapshot = yield* reindex(ctx.cwd);
            return `Indexed ${snapshot.files.size} source files and ${snapshot.packages.length} workspace packages.`;
          }

          const snapshot = yield* cached(ctx.cwd);
          const { edges: graph } = yield* project.link(snapshot);

          const relative = (file: string) => path.relative(ctx.cwd, file);
          if (command._tag === "file") {
            const absolute = path.resolve(ctx.cwd, command.path);
            const edges = graph.get(absolute);
            if (!edges) return `${command.path}: not found in the current project index`;
            return edges.length
              ? report(relative(absolute), edges.map((e) => toFinding(e, absolute, relative)))
              : `${command.path}: no effects found`;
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
          if (command._tag === "report") {
            lines.push("", "Effectful files:", ...files.slice(0, 80).map(({ file, edges }) =>
              `  ${file} (${edges.length} edges)`,
            ));
            if (files.length > 80) lines.push(`  ... and ${files.length - 80} more files`);
          }
          return lines.join("\n");
        }),
      );
      const output = Exit.isSuccess(exit) ? exit.value : `pi-edges /edges ${command._tag} failed: ${reason(exit.cause)}`;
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
      "Design context for TS/JS changes that may add or move observable behavior. Use before designing API/database/filesystem access, persistence, authentication, caching, messaging, process work, timers, logging, clock/random access, external-state mutation, or refactors that change effect ownership. Pass only the likely target files and immediate collaborators. Lists functions with direct and inherited effects so you can place new behavior at an existing boundary. [unknown] marks unresolved calls; missing edges do not prove purity. Skip docs/questions and obviously isolated pure edits. Do not pass the whole repository or directory-wide globs.",
    promptSnippet: "Call before editing TS/JS to see which functions already perform effects and which stay effect-free, so new effects land at existing edges",
    promptGuidelines: [
      "Use find_edges before designing a TS/JS change when it may add, move, or depend on network/database/filesystem/storage/process access, timers, logging, clock/random access, external-state mutation, or a service/repository/controller/domain boundary.",
      "Concrete triggers include adding an API or database call, persistence, authentication, caching, messaging, background work, telemetry, or moving/refactoring a shared function whose effect ownership or callers may change. Skip questions, reviews, docs-only edits, comments/formatting, and obviously isolated pure transformations.",
      "Start with a cheap, targeted find_edges call on likely target files and immediate collaborators. Do not scan the repository to discover scope, pass directory-wide globs, or export_graph for routine planning; expand only when a named seam requires it.",
      "Use trace_effect for one suspected function-to-effect path and impact_analysis for one function whose callers affect the design decision. Do not use either as a bulk scanner.",
      "Use the result to decide which module owns the effect and what value/capability should cross the boundary. Keep core functions free of new effects by passing values in (now, ids, responses) rather than calling outward.",
      "After editing, call find_edges on changed files and check_boundaries when project policies exist. Review newly detected effects and unresolved calls; missing edges do not prove purity.",
      "Use export_graph only when the user asks for a Mermaid diagram; it is not part of implementation.",
    ],
    parameters: Schema.toJsonSchemaDocument(Params).schema,
    execute(_id, params, signal, _onUpdate, ctx) {
      const program = Effect.gen(function*() {
        const { paths } = yield* Schema.decodeUnknownEffect(Params)(params);
        const path = yield* Path.Path;
        const project = yield* EdgeProject;
        const { edges: graph } = yield* project.link(yield* forTool(ctx.cwd));
        const relativeEdges = (absolute: string) =>
          graph.get(absolute)?.map((edge) => toFinding(edge, absolute, (file) => path.relative(ctx.cwd, file)));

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
    description: "Trace one specific function-to-effect path after a targeted find_edges scan leaves an architectural question: show how a function reaches a detected side effect through local calls, relative imports, barrel exports and workspace packages. Useful when deciding whether a service/domain function can move or which layer should own an I/O operation. Do not use for broad exploration.",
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
    description: "Before changing a shared function's dependencies, purity, or architectural location, find its direct and transitive callers across the project (resolved relative imports, barrel exports and workspace packages). Use after find_edges when caller impact changes the design decision; also reports effects associated with the target. Query one function, not the whole graph.",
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
          ? result.effects.map((e) => toFinding(e, result.target.file, (f) => path.relative(ctx.cwd, f))).map((edge) => `  ${edge.primitive} [${edge.category}/${edge.confidence}] line ${edge.line}`)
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
