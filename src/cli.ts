#!/usr/bin/env node
import { NodeCrypto, NodeServices } from "@effect/platform-node";
import { Effect, Layer, ManagedRuntime, Path } from "effect";
import { makeCache } from "./cache.js";
import { createBaseline, readBaseline, writeBaseline } from "./baseline.js";
import { link, linkDetailed } from "./link.js";
import { toMermaid } from "./diagram.js";
import { loadProject } from "./project.js";
import { applySuppressions, checkBoundaries, formatBoundaryViolations } from "./policy.js";
import { readProjectConfig } from "./config.js";
import { report } from "./core.js";
import { compareBaseline } from "./baseline.js";

const usage = `pi-edges — inspect effects and enforce architecture boundaries

Usage:
  pi-edges analyze [file ...]  Analyze selected files (defaults to the project)
  pi-edges check               Report new boundary violations (exit 1 if found)
  pi-edges baseline            Save current unsuppressed findings as the baseline
  pi-edges graph                Export a Mermaid call/effect graph
  pi-edges --help              Show this help
`;

const args = process.argv.slice(2);
const command = args.shift() ?? "analyze";
if (command === "--help" || command === "-h" || command === "help") {
  console.log(usage);
} else if (!["analyze", "check", "baseline", "graph"].includes(command)) {
  console.error(`Unknown command: ${command}\n\n${usage}`);
  process.exitCode = 2;
} else {
  const cwd = process.cwd();
  const runtime = ManagedRuntime.make(Layer.mergeAll(NodeServices.layer, NodeCrypto.layerDigest));
  const program = Effect.gen(function*() {
    const path = yield* Path.Path;
    const factsIn = yield* makeCache;
    const snapshot = yield* loadProject(cwd, factsIn);
    const linked = linkDetailed(snapshot.files, (from, specifier) => path.resolve(path.dirname(from), specifier), snapshot.packages);
    const graph = linked.edges;

    if (command === "graph") {
      console.log(toMermaid(linked, cwd));
      return;
    }

    if (command === "analyze") {
      const files = args.length ? args.map((file) => path.resolve(cwd, file)) : [...snapshot.files.keys()];
      const lines = files.map((file) => {
        const edges = graph.get(file);
        const relative = path.relative(cwd, file);
        if (!edges) return `${relative}: not found in the project index`;
        return edges.length ? report(relative, edges) : `${relative}: no effects found`;
      });
      console.log(lines.join("\n"));
      return;
    }

    const config = yield* readProjectConfig(cwd);
    const violations = checkBoundaries(graph, config.boundaries, (file) => path.relative(cwd, file));
    const filtered = applySuppressions(violations, config.suppressions);
    if (command === "baseline") {
      const baseline = createBaseline(filtered.active);
      yield* writeBaseline(cwd, baseline);
      console.log(`Wrote ${baseline.entries.length} known findings to .pi/edges-baseline.json`);
      return;
    }

    const baseline = yield* readBaseline(cwd);
    const comparison = compareBaseline(filtered.active, baseline);
    console.log(formatBoundaryViolations(
      comparison.newViolations,
      comparison.baselineViolations,
      filtered.suppressed,
      config.boundaries.length,
    ));
    if (comparison.newViolations.length > 0) process.exitCode = 1;
  });

  try {
    await runtime.runPromise(program);
  } catch (error) {
    console.error(`[pi-edges] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 2;
  } finally {
    await runtime.dispose();
  }
}
