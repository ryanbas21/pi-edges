import { Effect, FileSystem, Path, Schema, SchemaTransformation } from "effect";
import { effectRule } from "../analysis/core.js";
import { AnalysisError } from "./errors.js";
import { Category, EffectCategory } from "../effects/edge.js";
import { BindingNameSchema, ModuleSpecifierSchema } from "../bindings/bindings.js";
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

const NormalizedBoundaryRule = Schema.Struct({
  name: Schema.String,
  include: Schema.Array(Schema.instanceOf(RegExp)),
  forbid: Schema.Array(Schema.Literals(Category)),
  severity: Schema.optionalKey(Schema.Literals(["warning", "error"] as const)),
  message: Schema.optionalKey(Schema.String),
});
const NormalizedBoundarySuppression = Schema.Struct({
  rule: Schema.optionalKey(Schema.String),
  file: Schema.optionalKey(Schema.instanceOf(RegExp)),
  fn: Schema.optionalKey(Schema.String),
  primitive: Schema.optionalKey(Schema.String),
  category: Schema.optionalKey(Schema.Literals(Category)),
  reason: Schema.String,
});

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

const EffectRuleSchema = Schema.Struct({
  module: ModuleSpecifierSchema,
  imports: Schema.optionalKey(Schema.Array(BindingNameSchema)),
  category: Schema.Literals(EffectCategory),
});
export type EffectRule = typeof EffectRuleSchema.Type;

export const ProjectConfigSchema = Schema.Struct({
  enabled: Schema.Boolean,
  effects: Schema.Array(EffectRuleSchema),
  boundaries: Schema.Array(BoundaryRule),
  suppressions: Schema.Array(BoundarySuppression),
});
export type ProjectConfig = typeof ProjectConfigSchema.Type;

const decodeProjectConfig = Schema.decodeUnknownSync(ProjectConfigSchema);

const defaults = (decoded: typeof ConfigDocument.Type): ProjectConfig =>
  decodeProjectConfig({
    enabled: decoded.enabled ?? true,
    effects: (decoded.effects ?? []).map(effectRule),
    boundaries: decoded.boundaries ?? [],
    suppressions: decoded.suppressions ?? [],
  });

/**
 * Read and decode the project file once. Absence is represented as undefined;
 * malformed content fails with the schema's ParseError and is never defaulted.
 */
export const readProjectConfig = (cwd: string) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const configPath = path.join(cwd, ".pi", "edges.json");
    if (!(yield* fs.exists(configPath))) return undefined;
    const raw = yield* fs.readFileString(configPath);
    return yield* Schema.decodeUnknownEffect(ConfigJson)(raw).pipe(
      Effect.map(defaults),
      Effect.mapError((cause) => new AnalysisError({ operation: `decoding project config ${configPath}`, cause })),
    );
  });

export type ConfigState = "missing" | "disabled" | "empty" | "configured";

/** Derive onboarding state from the same full decoder used by policy evaluation. */
export const configState = (cwd: string) =>
  Effect.map(readProjectConfig(cwd), (config): ConfigState => {
    if (config === undefined) return "missing";
    if (!config.enabled) return "disabled";
    return config.boundaries.length + config.effects.length > 0 ? "configured" : "empty";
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
