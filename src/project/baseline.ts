import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Category } from "../analysis/core.js";
import type { BoundaryViolation } from "../presentation/policy.js";

export const BaselineEntrySchema = Schema.Struct({
  rule: Schema.String,
  file: Schema.String,
  fn: Schema.String,
  primitive: Schema.String,
  category: Schema.Literals(Category),
});
export type BaselineEntry = typeof BaselineEntrySchema.Type;

export const BoundaryBaselineSchema = Schema.Struct({
  version: Schema.Literal(1),
  entries: Schema.Array(BaselineEntrySchema),
});
export type BoundaryBaseline = typeof BoundaryBaselineSchema.Type;

const BaselineJson = Schema.fromJsonString(BoundaryBaselineSchema);
const decodeBaseline = Schema.decodeUnknownSync(BoundaryBaselineSchema);

const keyOf = (entry: BaselineEntry) =>
  JSON.stringify([entry.rule, entry.file, entry.fn, entry.primitive, entry.category]);

export const createBaseline = (violations: ReadonlyArray<BoundaryViolation>): BoundaryBaseline => {
  const entries = new Map<string, BaselineEntry>();
  for (const violation of violations) {
    const entry = {
      rule: violation.rule,
      file: violation.file,
      fn: violation.fn,
      primitive: violation.primitive,
      category: violation.category,
    };
    entries.set(keyOf(entry), entry);
  }
  return decodeBaseline({
    version: 1,
    entries: [...entries.values()].sort((a, b) =>
      a.file.localeCompare(b.file) || a.fn.localeCompare(b.fn) || a.rule.localeCompare(b.rule),
    ),
  });
};

export const compareBaseline = (
  violations: ReadonlyArray<BoundaryViolation>,
  baseline: BoundaryBaseline,
) => {
  const known = new Set(baseline.entries.map(keyOf));
  return {
    newViolations: violations.filter((violation) => !known.has(keyOf(violation))),
    baselineViolations: violations.filter((violation) => known.has(keyOf(violation))),
  };
};

export const readBaseline = (cwd: string) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const file = path.join(cwd, ".pi", "edges-baseline.json");
    if (!(yield* fs.exists(file))) return { version: 1, entries: [] } satisfies BoundaryBaseline;
    const raw = yield* fs.readFileString(file);
    return yield* Schema.decodeUnknownEffect(BaselineJson)(raw).pipe(
      Effect.tapError((error) => Effect.logWarning(`[pi-edges] invalid boundary baseline ${file}; treating findings as new: ${String(error)}`)),
      Effect.orElseSucceed(() => ({ version: 1, entries: [] } satisfies BoundaryBaseline)),
    );
  });

export const writeBaseline = (cwd: string, baseline: BoundaryBaseline) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = path.join(cwd, ".pi");
    if (!(yield* fs.exists(directory))) yield* fs.makeDirectory(directory);
    const json = yield* Schema.encodeEffect(BaselineJson)(baseline);
    yield* fs.writeFileString(path.join(directory, "edges-baseline.json"), json);
  });
