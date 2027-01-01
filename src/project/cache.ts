// Per-file graph facts, held in memory and on disk, keyed by content hash.
import { Effect, FileSystem, MutableHashMap, Option, Path, Schema } from "effect";
import type { BadArgument, PlatformError } from "effect/PlatformError";
import { Digest } from "effect/crypto";
import { KeyValueStore } from "effect/persistence";
import ts from "typescript";
import { analyze, type Facts } from "../analysis/core.js";
import { asFunctionName, EffectCategory } from "../effects/edge.js";
import { asBindingName, asModuleSpecifier } from "../bindings/bindings.js";
import { ImportSchema, ExportSchema } from "../modules/modules.js";
import { readProjectConfig, type ProjectConfig } from "./config.js";
import { attempt, type AnalysisError } from "./errors.js";

const Entry = Schema.fromJsonString(
  Schema.Struct({
    key: Schema.String,
    facts: Schema.Struct({
      edges: Schema.Array(Schema.Union([
        Schema.Struct({ _tag: Schema.Literal("Direct"), fn: Schema.String, primitive: Schema.String, category: Schema.Literals(EffectCategory), confidence: Schema.Literal("high"), line: Schema.Number }),
        Schema.Struct({ _tag: Schema.Literal("Unresolved"), fn: Schema.String, callee: Schema.String, category: Schema.Literal("unknown"), confidence: Schema.Literal("low"), line: Schema.Number }),
      ])),
      calls: Schema.Array(Schema.Struct({ from: Schema.String, to: Schema.String, line: Schema.Number })),
      pending: Schema.Array(
        Schema.Struct({ from: Schema.String, local: Schema.String, line: Schema.Number, construction: Schema.optionalKey(Schema.Boolean) }),
      ),
      imports: Schema.Array(ImportSchema),
      exports: Schema.Array(ExportSchema),
    }),
  }),
);

type StoredEntry = typeof Entry.Type;
type StoredFacts = StoredEntry["facts"];
type CachedEntry = Readonly<{ key: string; facts: Facts }>;

const decodeStoredFacts = (facts: StoredFacts): Facts => ({
  ...facts,
  imports: facts.imports.map((item) => item._tag === "NamedImport"
    ? { ...item, local: asBindingName(item.local), imported: asBindingName(item.imported), specifier: asModuleSpecifier(item.specifier) }
    : { ...item, local: asBindingName(item.local), specifier: asModuleSpecifier(item.specifier) }),
  exports: facts.exports.map((item) => {
    switch (item._tag) {
      case "LocalExport":
        return { ...item, name: asBindingName(item.name), fn: asFunctionName(item.fn) };
      case "ReExport":
        return {
          ...item,
          name: asBindingName(item.name),
          imported: item.imported._tag === "Named"
            ? { ...item.imported, name: asBindingName(item.imported.name) }
            : item.imported,
          specifier: asModuleSpecifier(item.specifier),
        };
      case "StarExport":
        return { ...item, specifier: asModuleSpecifier(item.specifier) };
      case "DefaultExport":
        return { ...item, fn: asFunctionName(item.fn) };
    }
  }),
});

const encodeStoredFacts = (facts: Facts): StoredFacts => ({
  ...facts,
  imports: facts.imports.map((item) => item._tag === "NamedImport"
    ? { ...item, local: String(item.local), imported: String(item.imported), specifier: String(item.specifier) }
    : { ...item, local: String(item.local), specifier: String(item.specifier) }),
  exports: facts.exports.map((item) => {
    switch (item._tag) {
      case "LocalExport":
        return { ...item, name: String(item.name), fn: String(item.fn) };
      case "ReExport":
        return {
          ...item,
          name: String(item.name),
          imported: item.imported._tag === "Named"
            ? { ...item.imported, name: String(item.imported.name) }
            : item.imported,
          specifier: String(item.specifier),
        };
      case "StarExport":
        return { ...item, specifier: String(item.specifier) };
      case "DefaultExport":
        return { ...item, fn: String(item.fn) };
    }
  }),
});

type CacheLookup =
  | { readonly _tag: "Missing" }
  | { readonly _tag: "Decoded"; readonly entry: CachedEntry }
  | { readonly _tag: "Corrupt" };

const decodeCacheLookup = (value: unknown | undefined): Effect.Effect<CacheLookup> =>
  value === undefined
    ? Effect.succeed({ _tag: "Missing" })
    : Schema.decodeUnknownEffect(Entry)(value).pipe(
      Effect.map((entry): CacheLookup => ({ _tag: "Decoded", entry: { key: entry.key, facts: decodeStoredFacts(entry.facts) } })),
      Effect.orElseSucceed((): CacheLookup => ({ _tag: "Corrupt" })),
    );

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
  const sources = yield* Effect.forEach(["../bindings/bindings", "../effects/edge", "../analysis/core", "../effects/effect-library", "../graph/graph", "../effects/pure", "../modules/modules", "./cache", "./config"], (name) =>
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
          const entry: StoredEntry = { key, facts: encodeStoredFacts(facts) };
          MutableHashMap.set(memory, absolute, { key, facts });
          yield* onDisk((store) =>
            store.set(".gitignore", "*\n").pipe(
              Effect.andThen(Schema.encodeEffect(Entry)(entry)),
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
