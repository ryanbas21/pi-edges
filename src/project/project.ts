// Shell: find the source files under a directory and load their facts.
import { Data, Effect, FileSystem, Path, Schema, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import type { Facts } from "../analysis/core.js";
import type { Package } from "./workspace.js";

const SKIP = new Set(["node_modules", ".git", ".pi", "dist", "build", "coverage", ".svelte-kit", ".nx"]);

const Manifest = Schema.fromJsonString(
  Schema.Struct({
    // Private roots and `{"type":"module"}` markers have no name; that is valid.
    name: Schema.optionalKey(Schema.String),
    exports: Schema.optionalKey(Schema.Unknown),
    source: Schema.optionalKey(Schema.String),
    types: Schema.optionalKey(Schema.String),
    module: Schema.optionalKey(Schema.String),
    main: Schema.optionalKey(Schema.String),
  }),
);

export interface Snapshot { files: ReadonlyMap<string, Facts>; packages: ReadonlyArray<Package> }

const readPackage = (manifest: string) =>
  FileSystem.FileSystem.pipe(
    Effect.flatMap((fs) => fs.readFileString(manifest)),
    Effect.flatMap((json) => Schema.decodeUnknownEffect(Manifest)(json)),
    Effect.map(({ name, ...found }): Package[] => name ? [{ ...found, name, manifest }] : []),
    Effect.tapError((error) => Effect.logWarning(
      `[pi-edges] ignoring invalid package manifest ${manifest}: ${String(error)}`,
    )),
    Effect.orElseSucceed((): Package[] => []),
  );

class NotAGitRepository extends Data.TaggedError("NotAGitRepository") {}

const isManifest = (path: string) => /[\\/]package\.json$/.test(path);

export const isSource = (path: string) => /\.[cm]?[tj]sx?$/.test(path) && !/\.d\.[cm]?ts$/.test(path);

const sourceFiles = (directory: string): Effect.Effect<string[], never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const names = yield* fs.readDirectory(directory);
    const nested = yield* Effect.forEach(names.filter((n) => !SKIP.has(n)), (name) => {
      const full = path.join(directory, name);
      return fs.stat(full).pipe(
        Effect.flatMap((info) =>
          info.type === "Directory" ? sourceFiles(full) : Effect.succeed(isSource(full) || isManifest(full) ? [full] : []),
        ),
        Effect.orElseSucceed((): string[] => []),
      );
    });
    return nested.flat();
  }).pipe(Effect.orElseSucceed((): string[] => []));

// Tracked and untracked-but-not-ignored files under `cwd`, as git sees them.
// Fails outside a git repository.
const gitFiles = Effect.fn("gitFiles")(function*(cwd: string) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const path = yield* Path.Path;
  const handle = yield* spawner.spawn(
    ChildProcess.make("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd, stderr: "ignore" }),
  );
  const [output, code] = yield* Effect.all(
    [handle.stdout.pipe(Stream.decodeText(), Stream.mkString), handle.exitCode],
    { concurrency: 2 },
  );
  if (code !== 0) return yield* new NotAGitRepository();
  return output
    .split("\0")
    .filter((file) => file && !file.split("/").some((part) => SKIP.has(part)))
    .filter((file) => isSource(file) || isManifest(`/${file}`))
    .map((file) => path.join(cwd, file));
}, Effect.scoped);

// Without git there are no ignore rules to apply, so walk the directory.
const projectFiles = (cwd: string) => gitFiles(cwd).pipe(Effect.catch(() => sourceFiles(cwd)));

// Unreadable files are left out, so calls into them stay unknown.
export const loadProject = <E, R>(cwd: string, factsIn: (cwd: string, file: string) => Effect.Effect<Facts, E, R>) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    // Git still lists tracked files that were deleted but not staged.
    const found = yield* Effect.filter(
      yield* projectFiles(cwd),
      (file) => fs.exists(file).pipe(Effect.orElseSucceed(() => false)),
      { concurrency: 16 },
    );
    const packages = yield* Effect.forEach(found.filter(isManifest), readPackage, { concurrency: 16 });
    const loaded = yield* Effect.forEach(
      found.filter(isSource),
      (file) => factsIn(cwd, file).pipe(Effect.map((facts) => [[file, facts] as const]), Effect.orElseSucceed(() => [])),
      { concurrency: 16 },
    );
    const snapshot: Snapshot = { files: new Map(loaded.flat()), packages: packages.flat() };
    return snapshot;
  });

const FULL_REFRESH_FILENAMES = new Set(["package.json", "tsconfig.json", "pnpm-workspace.yaml", ".gitignore"]);

const requiresFullRefresh = (files: ReadonlyArray<string>) =>
  files.some((file) => file === ".pi/edges.json" || FULL_REFRESH_FILENAMES.has(file.split("/").at(-1) ?? ""));

// Update a known set of source files without re-enumerating the whole project.
// Changes to ignore rules, manifests, compiler config, or the effect registry require a full refresh.
export const refreshProject = <E, R>(
  cwd: string,
  previous: Snapshot,
  changedFiles: ReadonlyArray<string>,
  factsIn: (cwd: string, file: string) => Effect.Effect<Facts, E, R>,
) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const normalized = changedFiles.map((file) => path.relative(cwd, path.resolve(cwd, file)).replace(/\\/g, "/"));
    if (requiresFullRefresh(normalized)) return yield* loadProject(cwd, factsIn);

    const files = new Map(previous.files);
    for (const relative of normalized) {
      if (relative === ".." || relative.startsWith("../") || path.isAbsolute(relative) || !isSource(relative)) continue;
      const absolute = path.resolve(cwd, relative);
      if (!(yield* fs.exists(absolute))) {
        files.delete(absolute);
        continue;
      }
      if (!files.has(absolute)) return yield* loadProject(cwd, factsIn);
      const facts = yield* factsIn(cwd, absolute).pipe(Effect.option);
      if (facts._tag === "Some") files.set(absolute, facts.value);
      else files.delete(absolute);
    }
    return { files, packages: previous.packages } satisfies Snapshot;
  });

