// Shell: the index -> link -> check pipeline shared by the Pi extension and the CLI.
import { Context, Effect, FileSystem, Layer, Path } from "effect";
import { compareBaseline, createBaseline, readBaseline, writeBaseline } from "./baseline.js";
import { makeCache } from "./cache.js";
import { attempt } from "./errors.js";
import { readProjectConfig } from "./config.js";
import { linkDetailed } from "../analysis/link.js";
import { applySuppressions, checkBoundaries } from "../presentation/policy.js";
import { loadProject, refreshProject, type Snapshot } from "./project.js";
import { inferConfig, writeInferredConfig } from "../analysis/init.js";

export class EdgeProject extends Context.Service<EdgeProject>()("pi-edges/EdgeProject", {
  make: Effect.gen(function*() {
    const cache = yield* makeCache;

    /**
     * One indexing pass: config and analyzer version are read once per pass,
     * and only the effect registry keys cached facts, so tuning boundary
     * rules never forces re-analysis.
     */
    const pass = (cwd: string) =>
      Effect.map(cache.beginIndex(cwd), (passIndex) => ({
        passIndex,
        factsIn: (file: string) =>
          passIndex.factsIn(file).pipe(Effect.tapError((error) =>
            Effect.logWarning(`[pi-edges] skipping ${file}: ${error.message}`),
          )),
      }));

    /** Index every source file under `cwd`, pruning entries for deleted files. */
    const index = (cwd: string) =>
      Effect.gen(function*() {
        const { passIndex, factsIn } = yield* pass(cwd);
        const snapshot = yield* loadProject(cwd, (_cwd, file) => factsIn(file));
        yield* passIndex.prune([...snapshot.files.keys()]);
        return snapshot;
      });

    /** Re-analyze known files without re-enumerating the project. */
    const refresh = (cwd: string, previous: Snapshot, files: ReadonlyArray<string>) =>
      Effect.flatMap(pass(cwd), ({ factsIn }) => refreshProject(cwd, previous, files, (_cwd, file) => factsIn(file)));

    /** Join a snapshot's per-file facts into effect edges and resolved calls. */
    const link = Effect.fn("EdgeProject.link")(function*({ files, packages }: Snapshot, cwd?: string) {
      const path = yield* Path.Path;
      const config = cwd === undefined ? undefined : yield* readProjectConfig(cwd);
      return yield* attempt("linking the project", () =>
        linkDetailed(
          files,
          (from, specifier) => path.resolve(path.dirname(from), specifier),
          packages,
          config?.effects ?? [],
          cwd === undefined ? (file) => file : (file) => path.relative(cwd, file).replace(/\\/g, "/"),
        ));
    });

    const violationsIn = Effect.fn("EdgeProject.violationsIn")(function*(cwd: string, snapshot: Snapshot) {
      const path = yield* Path.Path;
      const config = yield* readProjectConfig(cwd);
      const { edges } = yield* link(snapshot, cwd);
      const status = config === undefined ? "Missing" : config.enabled ? "Configured" : "Disabled";
      const boundaries = config?.enabled ? config.boundaries : [];
      const suppressions = config?.enabled ? config.suppressions : [];
      const violations = checkBoundaries(edges, boundaries, (file) => path.relative(cwd, file));
      return {
        config: status,
        rulesChecked: boundaries.length,
        ...applySuppressions(violations, suppressions),
      };
    });

    /** Evaluate boundary rules, splitting findings into new, known and suppressed. */
    const check = Effect.fn("EdgeProject.check")(function*(cwd: string, snapshot: Snapshot) {
      const { config, rulesChecked, active, suppressed } = yield* violationsIn(cwd, snapshot);
      return { config, rulesChecked, suppressed, ...compareBaseline(active, yield* readBaseline(cwd)) };
    });

    /** Accept the current unsuppressed findings. Returns how many were recorded. */
    const acceptBaseline = Effect.fn("EdgeProject.acceptBaseline")(function*(cwd: string, snapshot: Snapshot) {
      const { config, active } = yield* violationsIn(cwd, snapshot);
      if (config !== "Configured") return yield* Effect.fail(new Error(`Cannot write a baseline while project config is ${config.toLowerCase()}.`));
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
