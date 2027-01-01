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
  enabled: boolean;
  effects: ReadonlyArray<EffectRule>;
  boundaries: ReadonlyArray<BoundaryRule>;
  suppressions: ReadonlyArray<BoundarySuppression>;
}

const ConfigSchema = Schema.fromJsonString(Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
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
    if (!raw) return { raw, enabled: true, effects: [], boundaries: [], suppressions: [] } satisfies ProjectConfig;
    const decoded = yield* Schema.decodeUnknownEffect(ConfigSchema)(raw).pipe(
      Effect.tapError((error) => Effect.logWarning(`[pi-edges] invalid project config ${configPath}; using built-in effects and no boundary rules: ${String(error)}`)),
      Effect.orElseSucceed(() => ({ enabled: undefined, effects: undefined, boundaries: undefined, suppressions: undefined })),
    );
    return {
      raw,
      enabled: decoded.enabled ?? true,
      effects: decoded.effects ?? [],
      boundaries: decoded.boundaries ?? [],
      suppressions: decoded.suppressions ?? [],
    } satisfies ProjectConfig;
  });

const StateSchema = Schema.fromJsonString(Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  effects: Schema.optionalKey(Schema.Array(Schema.Unknown)),
  boundaries: Schema.optionalKey(Schema.Array(Schema.Unknown)),
}));

/** How configuration stands for this project: absent, explicitly off, empty, or with rules. */
export type ConfigState = "missing" | "disabled" | "empty" | "configured";

/**
 * Classify the project's configuration state without interpreting the rules.
 *
 * An invalid file counts as configured: the human wrote something, so the
 * first-use prompt must not overwrite it. `enabled: false` is the persisted
 * "don't ask again" answer; deleting the file resets it.
 *
 * @param {string} cwd - The project root.
 * @returns {Effect.Effect<ConfigState, never, FileSystem.FileSystem | Path.Path>} The configuration state.
 * @category Config
 * @since 0.5.0
 */
export const configState = (cwd: string) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const file = path.join(cwd, ".pi", "edges.json");
    if (!(yield* fs.exists(file))) return "missing" satisfies ConfigState;
    const decoded = yield* Schema.decodeUnknownEffect(StateSchema)(yield* fs.readFileString(file)).pipe(
      Effect.orElseSucceed(() => ({ enabled: undefined, effects: undefined, boundaries: undefined })),
    );
    if (decoded.enabled === false) return "disabled" satisfies ConfigState;
    return (decoded.boundaries?.length ?? 0) + (decoded.effects?.length ?? 0) > 0
      ? "configured" satisfies ConfigState
      : "empty" satisfies ConfigState;
  });

/**
 * Record that this project does not want generated boundary configuration.
 *
 * @param {string} cwd - The project root.
 * @returns {Effect.Effect<void, import("effect").PlatformError.PlatformError, FileSystem.FileSystem | Path.Path>} Completion of the write.
 * @category Config
 * @since 0.5.0
 */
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
