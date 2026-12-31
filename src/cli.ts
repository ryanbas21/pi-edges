import { Console, Effect, Path } from "effect";
import { Argument, Command } from "effect/cli";
import { report } from "./core.js";
import { toFinding } from "./edge.js";
import { toMermaid } from "./diagram.js";
import { formatBoundaryViolations } from "./policy.js";
import { EdgeProject } from "./service.js";

/** Index the current directory. */
const indexed = Effect.gen(function*() {
  const cwd = process.cwd();
  const project = yield* EdgeProject;
  return { cwd, project, snapshot: yield* project.index(cwd) };
});

const analyze = Command.make(
  "analyze",
  { files: Argument.String("file").pipe(Argument.variadic()) },
  ({ files }) =>
    Effect.gen(function*() {
      const path = yield* Path.Path;
      const { cwd, project, snapshot } = yield* indexed;
      const { edges: graph } = yield* project.link(snapshot);
      const targets = files.length > 0 ? files.map((file) => path.resolve(cwd, file)) : [...graph.keys()];
      const lines = targets.map((file) => {
        const edges = graph.get(file);
        const relative = path.relative(cwd, file);
        if (!edges) return `${relative}: not found in the project index`;
        return edges.length > 0 ? report(relative, edges.map((e) => toFinding(e, file, (f) => path.relative(cwd, f)))) : `${relative}: no effects found`;
      });
      yield* Console.log(lines.join("\n"));
    }),
).pipe(Command.withDescription("Analyze selected files, or the whole indexed project"));

const check = Command.make("check", {}, () =>
  Effect.gen(function*() {
    const { cwd, project, snapshot } = yield* indexed;
    const result = yield* project.check(cwd, snapshot);
    yield* Console.log(formatBoundaryViolations(
      result.newViolations,
      result.baselineViolations,
      result.suppressed,
      result.rulesChecked,
    ));
    if (result.newViolations.some((violation) => violation.severity === "error")) {
      yield* Effect.sync(() => {
        process.exitCode = 1;
      });
    }
  }),
).pipe(Command.withDescription("Report new architecture boundary violations"));

const baseline = Command.make("baseline", {}, () =>
  Effect.gen(function*() {
    const { cwd, project, snapshot } = yield* indexed;
    const count = yield* project.acceptBaseline(cwd, snapshot);
    yield* Console.log(`Wrote ${count} known findings to .pi/edges-baseline.json`);
  }),
).pipe(Command.withDescription("Accept current unsuppressed findings as the baseline"));

const graph = Command.make("graph", {}, () =>
  Effect.gen(function*() {
    const { cwd, project, snapshot } = yield* indexed;
    yield* Console.log(toMermaid(yield* project.link(snapshot), cwd));
  }),
).pipe(Command.withDescription("Export a Mermaid call/effect graph"));

export const cliCommand = Command.make("pi-edges").pipe(
  Command.withDescription("Inspect effects and enforce architecture boundaries"),
  Command.withSubcommands([analyze, check, baseline, graph]),
);
