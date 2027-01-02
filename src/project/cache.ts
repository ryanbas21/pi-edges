// Per-file graph facts, held in memory and on disk, keyed by content hash.
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type { BadArgument, PlatformError } from "effect/PlatformError";
import * as Digest from "effect/crypto/Digest";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import ts from "typescript";
import { analyze, FactsSchema, type Facts } from "../analysis/core.js";
import { readProjectConfig, type ProjectConfig } from "./config.js";
import { attempt, type AnalysisError } from "./errors.js";

const Entry = Schema.fromJsonString(
  Schema.Struct({
    key: Schema.String,
    facts: FactsSchema,
  }),
);

type CachedEntry = Readonly<{ key: string; facts: Facts }>;

type CacheLookup =
  | { readonly _tag: "Missing" }
  | { readonly _tag: "Decoded"; readonly entry: CachedEntry }
  | { readonly _tag: "Corrupt" };

const decodeCacheLookup = (value: unknown | undefined): Effect.Effect<CacheLookup> =>
  Effect.sync(() => {
    if (value === undefined) return { _tag: "Missing" };
    try {
      const entry = Schema.decodeUnknownSync(Entry)(value);
      return { _tag: "Decoded", entry: { key: entry.key, facts: entry.facts } };
    } catch {
      return { _tag: "Corrupt" };
    }
  });

const sha256 = Effect.fn("sha256")(function*(text: string) {
  const digest = yield* Digest.Digest;
  return yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(text));
});

// Editing the analyzer or upgrading TypeScript invalidates every entry.
// Recomputed at the start of every index (not cached for the process), so a
// live session that edits pi-edges itself sees the new analyzer on reindex.
const analyzerVersion = Effect.gen(function*() {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const sources = yield* Effect.forEach(["../bindings/bindings", "../effects/edge", "../analysis/core", "../effects/effect-library", "../graph/graph", "../effects/pure", "../effects/writes", "../modules/modules", "./cache", "./config"], (name) =>
    Effect.gen(function*() {
      // Development loads the .ts sources; npm packages load the compiled .js
      // files. Resolve whichever representation sits beside this module.
      const tsFile = yield* path.fromFileUrl(new URL(`${name}.ts`, import.meta.url));
      const jsFile = yield* path.fromFileUrl(new URL(`${name}.js`, import.meta.url));
      return yield* fs.exists(tsFile).pipe(
        Effect.flatMap((exists) => fs.readFileString(exists ? tsFile : jsFile)),
      );
    }),
  );
  return yield* sha256(ts.version + sources.join("\0"));
});

/** One indexing pass: the parsed config and analyzer version, read once. */
export interface Cache {
  readonly beginIndex: (cwd: string) => Effect.Effect<CacheIndex, CacheE, CacheR>;
}

/** Per-index cache view. Only the effect registry keys facts, so editing
 * boundary rules, suppressions, or `enabled` never triggers re-analysis. */
export interface CacheIndex {
  readonly config: ProjectConfig | undefined;
  readonly factsIn: (file: string) => Effect.Effect<Facts, CacheE, CacheR>;
  readonly prune: (survivors: ReadonlyArray<string>) => Effect.Effect<void, never, CacheR>;
}

type CacheR = FileSystem.FileSystem | Path.Path | Digest.Digest;
type CacheE = PlatformError | BadArgument | AnalysisError;

export const makeCache: Effect.Effect<Cache> = Effect.sync(() => {
  const memory = MutableHashMap.empty<string, CachedEntry>();

  const beginIndex = (cwd: string): Effect.Effect<CacheIndex, CacheE, CacheR> =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* readProjectConfig(cwd);
      const version = yield* analyzerVersion;
      // Only effects change a file's facts; rule tuning must not re-analyze.
      const registry = config?.effects ?? [];
      const registryHash = yield* sha256(JSON.stringify(registry));
      const directory = path.join(cwd, ".pi", "cache", "edges");

      const onDisk = <A, E>(use: (store: KeyValueStore.KeyValueStore) => Effect.Effect<A, E>) =>
        KeyValueStore.KeyValueStore.pipe(
          Effect.flatMap(use),
          Effect.provide(KeyValueStore.layerFileSystem(directory)),
        );

      const factsIn = (file: string): Effect.Effect<Facts, CacheE, CacheR> =>
        Effect.gen(function*() {
          const absolute = path.resolve(cwd, file);
          const source = yield* fs.readFileString(absolute);
          const key = `${version}:${registryHash}:${yield* sha256(source)}`;

          const hot = MutableHashMap.get(memory, absolute);
          if (Option.isSome(hot) && hot.value.key === key) return hot.value.facts;

          const id = yield* sha256(absolute);
          const cached = yield* onDisk((store) => store.get(id)).pipe(
            Effect.flatMap(decodeCacheLookup),
            Effect.orElseSucceed((): CacheLookup => ({ _tag: "Corrupt" })),
          );
          if (cached._tag === "Decoded" && cached.entry.key === key) {
            MutableHashMap.set(memory, absolute, cached.entry);
            return cached.entry.facts;
          }

          const facts = yield* attempt("analyzing source", () => analyze(absolute, source, registry));
          const entry = { key, facts };
          MutableHashMap.set(memory, absolute, { key, facts });
          yield* onDisk((store) =>
            store.set(".gitignore", "*\n").pipe(
              Effect.andThen(Effect.sync(() => Schema.encodeSync(Entry)(entry))),
              Effect.flatMap((json) => store.set(id, json)),
            ),
          ).pipe(
            Effect.tapError((error) => Effect.logWarning(`[pi-edges] cache write failed for ${absolute}: ${String(error)}`)),
            Effect.ignore,
          );
          return facts;
        });

      const prune = (survivors: ReadonlyArray<string>): Effect.Effect<void, never, CacheR> =>
        Effect.gen(function*() {
          const keep = new Set(yield* Effect.forEach(survivors, (file) => sha256(file)));
          const names = yield* fs.readDirectory(directory).pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<string>));
          yield* Effect.forEach(
            names.filter((name) => name !== ".gitignore" && !keep.has(name)),
            (name) => fs.remove(path.join(directory, name)).pipe(Effect.ignore),
            { discard: true },
          );
        });

      return { config, factsIn, prune } satisfies CacheIndex;
    });

  return { beginIndex } satisfies Cache;
});
