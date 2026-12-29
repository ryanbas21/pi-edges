import { Effect, FileSystem, Path, Schema } from "effect";
import { Category, type EffectRule } from "./core.js";

export interface BoundaryRule {
  name: string;
  include: ReadonlyArray<string>;
  forbid: ReadonlyArray<(typeof Category)[number]>;
  severity?: "warning" | "error";
  message?: string;
}

export interface ProjectConfig {
  raw: string;
  effects: ReadonlyArray<EffectRule>;
  boundaries: ReadonlyArray<BoundaryRule>;
}

const ConfigSchema = Schema.fromJsonString(Schema.Struct({
  effects: Schema.optionalKey(Schema.Array(Schema.Struct({
    module: Schema.String,
    imports: Schema.optionalKey(Schema.Array(Schema.String)),
    category: Schema.Literals(Category),
  }))),
  boundaries: Schema.optionalKey(Schema.Array(Schema.Struct({
    name: Schema.String,
    include: Schema.Array(Schema.String),
    forbid: Schema.Array(Schema.Literals(Category)),
    severity: Schema.optionalKey(Schema.Literals(["warning", "error"] as const)),
    message: Schema.optionalKey(Schema.String),
  }))),
}));

/** Read and validate .pi/edges.json. Invalid config degrades to built-in effects and no policies. */
export const readProjectConfig = (cwd: string) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const configPath = path.join(cwd, ".pi", "edges.json");
    const raw = (yield* fs.exists(configPath)) ? yield* fs.readFileString(configPath) : "";
    if (!raw) return { raw, effects: [], boundaries: [] } satisfies ProjectConfig;
    const decoded = yield* Schema.decodeUnknownEffect(ConfigSchema)(raw).pipe(
      Effect.tapError((error) => Effect.sync(() =>
        console.warn(`[pi-edges] invalid project config ${configPath}; using built-in effects and no boundary rules: ${String(error)}`),
      )),
      Effect.orElseSucceed(() => ({ effects: undefined, boundaries: undefined })),
    );
    return {
      raw,
      effects: decoded.effects ?? [],
      boundaries: decoded.boundaries ?? [],
    } satisfies ProjectConfig;
  });
