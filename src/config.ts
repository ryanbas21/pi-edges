import { Effect, FileSystem, Path, Schema, SchemaTransformation } from "effect";
import type { EffectRule } from "./core.js";
import { Category, EffectCategory } from "./edge.js";
import { glob } from "./glob.js";

/** A glob pattern, compiled as it is read. */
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

export interface ProjectConfig {
  raw: string;
  effects: ReadonlyArray<EffectRule>;
  boundaries: ReadonlyArray<BoundaryRule>;
  suppressions: ReadonlyArray<BoundarySuppression>;
}

const ConfigSchema = Schema.fromJsonString(Schema.Struct({
  effects: Schema.optionalKey(Schema.Array(Schema.Struct({
    module: Schema.String,
    imports: Schema.optionalKey(Schema.Array(Schema.String)),
    // A rule names an effect; "unknown" is only ever the analyzer's verdict.
    category: Schema.Literals(EffectCategory),
  }))),
  boundaries: Schema.optionalKey(Schema.Array(BoundaryRule)),
  suppressions: Schema.optionalKey(Schema.Array(BoundarySuppression)),
}));

/** Read and parse .pi/edges.json. Invalid config degrades to built-in effects and no policies. */
export const readProjectConfig = (cwd: string) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const configPath = path.join(cwd, ".pi", "edges.json");
    const raw = (yield* fs.exists(configPath)) ? yield* fs.readFileString(configPath) : "";
    if (!raw) return { raw, effects: [], boundaries: [], suppressions: [] } satisfies ProjectConfig;
    const decoded = yield* Schema.decodeUnknownEffect(ConfigSchema)(raw).pipe(
      Effect.tapError((error) => Effect.logWarning(`[pi-edges] invalid project config ${configPath}; using built-in effects and no boundary rules: ${String(error)}`)),
      Effect.orElseSucceed(() => ({ effects: undefined, boundaries: undefined, suppressions: undefined })),
    );
    return {
      raw,
      effects: decoded.effects ?? [],
      boundaries: decoded.boundaries ?? [],
      suppressions: decoded.suppressions ?? [],
    } satisfies ProjectConfig;
  });
