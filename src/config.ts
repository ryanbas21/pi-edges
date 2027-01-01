import { Effect, FileSystem, Path, Schema, SchemaTransformation } from "effect";
import type { PlatformError } from "effect/PlatformError";
import type { EffectRule } from "./core.js";
import { Category, EffectCategory } from "./edge.js";
import { glob } from "./glob.js";

/** A glob is compiled at the input boundary; consumers never handle unchecked patterns. */
const Glob = Schema.String.pipe(
  Schema.decodeTo(
    Schema.instanceOf(RegExp),
    SchemaTransformation.transform({ decode: glob, encode: (pattern: RegExp) => pattern.source }),
  ),
);

export const BoundaryRule = Schema.Struct({
  name: Schema.String,
  include: Schema.Array(Glob),
  forbid: Schema.Array(Schema.Literals(Category)),
  severity: Schema.optionalKey(Schema.Literals(["warning", "error"] as const)),
  message: Schema.optionalKey(Schema.String),
});
export type BoundaryRule = typeof BoundaryRule.Type;

export const BoundarySuppression = Schema.Struct({
  rule: Schema.optionalKey(Schema.String),
  file: Schema.optionalKey(Glob),
  fn: Schema.optionalKey(Schema.String),
  primitive: Schema.optionalKey(Schema.String),
  category: Schema.optionalKey(Schema.Literals(Category)),
  reason: Schema.String,
});
export type BoundarySuppression = typeof BoundarySuppression.Type;

const ConfigDocument = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  effects: Schema.optionalKey(Schema.Array(Schema.Struct({
    module: Schema.String,
    imports: Schema.optionalKey(Schema.Array(Schema.String)),
    category: Schema.Literals(EffectCategory),
  }))),
  boundaries: Schema.optionalKey(Schema.Array(BoundaryRule)),
  suppressions: Schema.optionalKey(Schema.Array(BoundarySuppression)),
});
const ConfigJson = Schema.fromJsonString(ConfigDocument);

export type ProjectConfig = Readonly<{
  enabled: boolean;
  effects: ReadonlyArray<EffectRule>;
  boundaries: ReadonlyArray<BoundaryRule>;
  suppressions: ReadonlyArray<BoundarySuppression>;
}>;

export type ConfigRead =
  | Readonly<{ _tag: "Missing" }>
  | Readonly<{ _tag: "Invalid"; path: string; reason: string }>
  | Readonly<{ _tag: "Valid"; config: ProjectConfig }>;

const defaults = (decoded: typeof ConfigDocument.Type): ProjectConfig => ({
  enabled: decoded.enabled ?? true,
  effects: decoded.effects ?? [],
  boundaries: decoded.boundaries ?? [],
  suppressions: decoded.suppressions ?? [],
});

/** Read and decode the project file exactly once; malformed input stays explicit. */
export const readProjectConfig = (cwd: string): Effect.Effect<ConfigRead, PlatformError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const configPath = path.join(cwd, ".pi", "edges.json");
    if (!(yield* fs.exists(configPath))) return { _tag: "Missing" } as const;
    const raw = yield* fs.readFileString(configPath);
    return yield* Schema.decodeUnknownEffect(ConfigJson)(raw).pipe(
      Effect.map((decoded) => ({ _tag: "Valid", config: defaults(decoded) }) as const),
      Effect.catch((error) => Effect.logWarning(
        `[pi-edges] invalid project config ${configPath}: ${String(error)}`,
      ).pipe(Effect.as({ _tag: "Invalid", path: configPath, reason: String(error) } as const))),
    );
  });

export type ConfigState = "missing" | "disabled" | "empty" | "configured" | "invalid";

/** Derive onboarding state from the same full decoder used by policy evaluation. */
export const configState = (cwd: string): Effect.Effect<ConfigState, PlatformError, FileSystem.FileSystem | Path.Path> =>
  Effect.map(readProjectConfig(cwd), (read): ConfigState => {
    if (read._tag === "Missing") return "missing";
    if (read._tag === "Invalid") return "invalid";
    if (!read.config.enabled) return "disabled";
    return read.config.boundaries.length + read.config.effects.length > 0 ? "configured" : "empty";
  });

/** Persist an explicit opt-out for this project. */
export const disableProjectConfig = (cwd: string) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = path.join(cwd, ".pi");
    if (!(yield* fs.exists(directory))) yield* fs.makeDirectory(directory);
    yield* fs.writeFileString(
      path.join(directory, "edges.json"),
      `${JSON.stringify({ enabled: false, boundaries: [], effects: [] }, null, 2)}\n`,
    );
  });
