import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import { report } from "../analysis/core.js";
import { toFinding } from "../effects/edge.js";
import { toMermaid } from "../presentation/diagram.js";
import { configState } from "../project/config.js";
import { AnalysisError } from "../project/errors.js";
import { formatBoundaryViolations } from "../presentation/policy.js";
import { EdgeProject } from "../project/service.js";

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
    const state = yield* configState(cwd);
    if (state === "missing" || state === "empty") {
      return yield* new AnalysisError({
        operation: "check",
        cause: state === "missing"
          ? "no project config; run `pi-edges init` to infer starting boundary rules. A 0-rule check proves nothing."
          : "no boundary rules in .pi/edges.json; add rules or run `pi-edges check` after deleting the file and re-running `pi-edges init`. A 0-rule check proves nothing.",
      });
    }
    if (state === "disabled") {
      yield* Console.log("pi-edges boundaries are disabled for this project (.pi/edges.json has \"enabled\": false).");
      return;
    }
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

const init = Command.make("init", {}, () =>
  Effect.gen(function*() {
    const { cwd, project } = yield* indexed;
    if ((yield* configState(cwd)) !== "missing") {
      yield* Console.log(".pi/edges.json already exists; not overwriting it. Delete it to re-infer.");
      return;
    }
    yield* Console.log(yield* project.init(cwd));
  }),
).pipe(Command.withDescription("Generate .pi/edges.json from detected conventions; seeds no baseline"));

export const cliCommand = Command.make("pi-edges").pipe(
  Command.withDescription("Inspect effects and enforce architecture boundaries"),
  Command.withSubcommands([analyze, check, baseline, graph, init]),
);
