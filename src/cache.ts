// Per-file graph facts, held in memory and on disk, keyed by content hash.
import { Effect, FileSystem, MutableHashMap, Option, Path, Schema } from "effect";
import { Digest } from "effect/crypto";
import { KeyValueStore } from "effect/persistence";
import ts from "typescript";
import { analyze } from "./core.js";
import { Category, EffectCategory } from "./edge.js";
import { readProjectConfig } from "./config.js";
import { attempt } from "./errors.js";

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
      imports: Schema.Array(Schema.Struct({ local: Schema.String, name: Schema.String, specifier: Schema.String })),
      exports: Schema.Array(
        Schema.Struct({ name: Schema.String, fn: Schema.String, specifier: Schema.optionalKey(Schema.String) }),
      ),
    }),
  }),
);

const sha256 = Effect.fn("sha256")(function*(text: string) {
  const digest = yield* Digest.Digest;
  return yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(text));
});

// Editing the analyzer or upgrading TypeScript invalidates every entry.
const analyzerVersion = Effect.gen(function*() {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const sources = yield* Effect.forEach(["bindings", "edge", "core", "effect-library", "graph", "pure", "modules", "cache", "config"], (name) =>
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

export const makeCache = Effect.gen(function*() {
  const version = yield* Effect.cached(analyzerVersion);
  const memory = MutableHashMap.empty<string, typeof Entry.Type>();

  // A broken or unwritable cache only costs a re-analysis.
  return Effect.fn("factsIn")(function*(cwd: string, file: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const absolute = path.resolve(cwd, file);
    const source = yield* fs.readFileString(absolute);
    const projectConfig = yield* readProjectConfig(cwd);
    const registryHash = yield* sha256(projectConfig.raw);
    const registry = projectConfig.effects;
    const key = `${yield* version}:${registryHash}:${yield* sha256(source)}`;

    const hot = MutableHashMap.get(memory, absolute);
    if (Option.isSome(hot) && hot.value.key === key) return hot.value.facts;

    const id = yield* sha256(absolute);
    const directory = path.join(cwd, ".pi", "cache", "edges");
    const onDisk = <A, E>(use: (store: KeyValueStore.KeyValueStore) => Effect.Effect<A, E>) =>
      KeyValueStore.KeyValueStore.pipe(
        Effect.flatMap(use),
        Effect.provide(KeyValueStore.layerFileSystem(directory)),
      );

    const stored = yield* onDisk((store) => store.get(id)).pipe(
      Effect.flatMap((stored) =>
        stored === undefined ? Effect.succeed(null) : Schema.decodeUnknownEffect(Entry)(stored),
      ),
      Effect.tapError((error) => Effect.logDebug(`[pi-edges] cache read failed for ${absolute}; re-analyzing: ${String(error)}`)),
      Effect.option,
    );
    if (Option.isSome(stored) && stored.value !== null && stored.value.key === key) {
      MutableHashMap.set(memory, absolute, stored.value);
      return stored.value.facts;
    }

    const facts = yield* attempt("analyzing source", () => analyze(absolute, source, registry));
    const entry: typeof Entry.Type = { key, facts };
    MutableHashMap.set(memory, absolute, entry);
    yield* onDisk((store) =>
      store.set(".gitignore", "*\n").pipe(
        Effect.andThen(Schema.encodeEffect(Entry)(entry)),
        Effect.flatMap((json) => store.set(id, json)),
      ),
    ).pipe(
      Effect.tapError((error) => Effect.logWarning(`[pi-edges] cache write failed for ${absolute}: ${String(error)}`)),
      Effect.ignore,
    );
    return entry.facts;
  });
});
