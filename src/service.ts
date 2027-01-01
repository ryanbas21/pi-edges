// Shell: the index -> link -> check pipeline shared by the Pi extension and the CLI.
import { Context, Effect, FileSystem, Layer, Path } from "effect";
import { compareBaseline, createBaseline, readBaseline, writeBaseline } from "./baseline.js";
import { makeCache } from "./cache.js";
import { attempt } from "./errors.js";
import { readProjectConfig } from "./config.js";
import { linkDetailed } from "./link.js";
import { applySuppressions, checkBoundaries } from "./policy.js";
import { loadProject, refreshProject, type Snapshot } from "./project.js";
import { inferConfig, writeInferredConfig } from "./init.js";

export class EdgeProject extends Context.Service<EdgeProject>()("pi-edges/EdgeProject", {
  make: Effect.gen(function*() {
    const cache = yield* makeCache;
    const factsIn = (cwd: string, file: string) =>
      cache(cwd, file).pipe(Effect.tapError((error) =>
        Effect.logWarning(`[pi-edges] skipping ${file}: ${error.message}`),
      ));

    /** Index every source file under `cwd`. */
    const index = (cwd: string) => loadProject(cwd, factsIn);

    /** Re-analyze known files without re-enumerating the project. */
    const refresh = (cwd: string, previous: Snapshot, files: ReadonlyArray<string>) =>
      refreshProject(cwd, previous, files, factsIn);

    /** Join a snapshot's per-file facts into effect edges and resolved calls. */
    const link = Effect.fn("EdgeProject.link")(function*({ files, packages }: Snapshot) {
      const path = yield* Path.Path;
      return yield* attempt("linking the project", () =>
        linkDetailed(files, (from, specifier) => path.resolve(path.dirname(from), specifier), packages));
    });

    const violationsIn = Effect.fn("EdgeProject.violationsIn")(function*(cwd: string, snapshot: Snapshot) {
      const path = yield* Path.Path;
      const config = yield* readProjectConfig(cwd);
      const { edges } = yield* link(snapshot);
      const violations = checkBoundaries(edges, config.boundaries, (file) => path.relative(cwd, file));
      return { rulesChecked: config.boundaries.length, ...applySuppressions(violations, config.suppressions) };
    });

    /** Evaluate boundary rules, splitting findings into new, known and suppressed. */
    const check = Effect.fn("EdgeProject.check")(function*(cwd: string, snapshot: Snapshot) {
      const { rulesChecked, active, suppressed } = yield* violationsIn(cwd, snapshot);
      return { rulesChecked, suppressed, ...compareBaseline(active, yield* readBaseline(cwd)) };
    });

    /** Accept the current unsuppressed findings. Returns how many were recorded. */
    const acceptBaseline = Effect.fn("EdgeProject.acceptBaseline")(function*(cwd: string, snapshot: Snapshot) {
      const { active } = yield* violationsIn(cwd, snapshot);
      const baseline = createBaseline(active);
      yield* writeBaseline(cwd, baseline);
      return baseline.entries.length;
    });

    /** Scan the project's own conventions and write a reviewable starting config. */
    const init = Effect.fn("EdgeProject.init")(function*(cwd: string) {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const snapshot = yield* index(cwd);
      const files = [...snapshot.files.keys()];
      const texts = yield* Effect.forEach(files, (file) =>
        fs.readFileString(file).pipe(
          Effect.map((text) => [path.relative(cwd, file).replace(/\\/g, "/"), text] as const),
          Effect.orElseSucceed(() => [path.relative(cwd, file), ""] as const),
        ), { concurrency: 8 });
      return yield* writeInferredConfig(cwd, inferConfig(Object.fromEntries(texts)));
    });

    return { index, refresh, link, check, acceptBaseline, init };
  }),
}) {
  static readonly layer = Layer.effect(this, this.make);
}
