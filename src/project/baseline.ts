import { Effect, FileSystem, Path, Schema } from "effect";
import { Category } from "../analysis/core.js";
import type { BoundaryViolation } from "../presentation/policy.js";

export interface BaselineEntry {
  rule: string;
  file: string;
  fn: string;
  primitive: string;
  category: (typeof Category)[number];
}

export interface BoundaryBaseline {
  version: 1;
  entries: ReadonlyArray<BaselineEntry>;
}

const BaselineSchema = Schema.fromJsonString(Schema.Struct({
  version: Schema.Literal(1),
  entries: Schema.Array(Schema.Struct({
    rule: Schema.String,
    file: Schema.String,
    fn: Schema.String,
    primitive: Schema.String,
    category: Schema.Literals(Category),
  })),
}));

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
  return {
    version: 1,
    entries: [...entries.values()].sort((a, b) =>
      a.file.localeCompare(b.file) || a.fn.localeCompare(b.fn) || a.rule.localeCompare(b.rule),
    ),
  };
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
    return yield* Schema.decodeUnknownEffect(BaselineSchema)(raw).pipe(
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
    yield* fs.writeFileString(path.join(directory, "edges-baseline.json"), JSON.stringify(baseline, null, 2));
  });
