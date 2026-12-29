import { Console, Effect, Path } from "effect";
import { Argument, Command } from "effect/cli";
import { makeCache } from "./cache.js";
import { compareBaseline, createBaseline, readBaseline, writeBaseline } from "./baseline.js";
import { readProjectConfig } from "./config.js";
import { report } from "./core.js";
import { link, linkDetailed } from "./link.js";
import { toMermaid } from "./diagram.js";
import { loadProject } from "./project.js";
import { applySuppressions, checkBoundaries, formatBoundaryViolations } from "./policy.js";

const analyze = Command.make(
  "analyze",
  { files: Argument.String("file").pipe(Argument.variadic()) },
  ({ files }) =>
    Effect.gen(function*() {
      const cwd = process.cwd();
      const path = yield* Path.Path;
      const factsIn = yield* makeCache;
      const snapshot = yield* loadProject(cwd, factsIn);
      const graph = link(snapshot.files, (from, specifier) => path.resolve(path.dirname(from), specifier), snapshot.packages);
      const targets = files.length > 0 ? files.map((file) => path.resolve(cwd, file)) : [...graph.keys()];
      const lines = targets.map((file) => {
        const edges = graph.get(file);
        const relative = path.relative(cwd, file);
        if (!edges) return `${relative}: not found in the project index`;
        return edges.length > 0 ? report(relative, edges) : `${relative}: no effects found`;
      });
      yield* Console.log(lines.join("\n"));
    }),
).pipe(Command.withDescription("Analyze selected files, or the whole indexed project"));

const check = Command.make("check", {}, () =>
  Effect.gen(function*() {
    const cwd = process.cwd();
    const path = yield* Path.Path;
    const factsIn = yield* makeCache;
    const snapshot = yield* loadProject(cwd, factsIn);
    const graph = link(snapshot.files, (from, specifier) => path.resolve(path.dirname(from), specifier), snapshot.packages);
    const config = yield* readProjectConfig(cwd);
    const violations = checkBoundaries(graph, config.boundaries, (file) => path.relative(cwd, file));
    const filtered = applySuppressions(violations, config.suppressions);
    const baseline = yield* readBaseline(cwd);
    const comparison = compareBaseline(filtered.active, baseline);
    yield* Console.log(formatBoundaryViolations(
      comparison.newViolations,
      comparison.baselineViolations,
      filtered.suppressed,
      config.boundaries.length,
    ));
    if (comparison.newViolations.some((violation) => violation.severity === "error")) {
      yield* Effect.sync(() => {
        process.exitCode = 1;
      });
    }
  }),
).pipe(Command.withDescription("Report new architecture boundary violations"));

const baseline = Command.make("baseline", {}, () =>
  Effect.gen(function*() {
    const cwd = process.cwd();
    const path = yield* Path.Path;
    const factsIn = yield* makeCache;
    const snapshot = yield* loadProject(cwd, factsIn);
    const graph = link(snapshot.files, (from, specifier) => path.resolve(path.dirname(from), specifier), snapshot.packages);
    const config = yield* readProjectConfig(cwd);
    const violations = checkBoundaries(graph, config.boundaries, (file) => path.relative(cwd, file));
    const filtered = applySuppressions(violations, config.suppressions);
    const current = createBaseline(filtered.active);
    yield* writeBaseline(cwd, current);
    yield* Console.log(`Wrote ${current.entries.length} known findings to .pi/edges-baseline.json`);
  }),
).pipe(Command.withDescription("Accept current unsuppressed findings as the baseline"));

const graph = Command.make("graph", {}, () =>
  Effect.gen(function*() {
    const cwd = process.cwd();
    const path = yield* Path.Path;
    const factsIn = yield* makeCache;
    const snapshot = yield* loadProject(cwd, factsIn);
    const linked = linkDetailed(
      snapshot.files,
      (from, specifier) => path.resolve(path.dirname(from), specifier),
      snapshot.packages,
    );
    yield* Console.log(toMermaid(linked, cwd));
  }),
).pipe(Command.withDescription("Export a Mermaid call/effect graph"));

export const cliCommand = Command.make("pi-edges").pipe(
  Command.withDescription("Inspect effects and enforce architecture boundaries"),
  Command.withSubcommands([analyze, check, baseline, graph]),
);
