import * as Schema from "effect/Schema";
import * as Match from "effect/Match";
// Parse, don't validate: what the analyzer learns stays in the type. Nothing here
// is ever recovered by taking a display string apart again.
export const EffectCategory = ["network", "fs", "process", "clock", "random", "timer", "storage", "dom", "console", "run", "mutation"] as const;
export type EffectCategory = (typeof EffectCategory)[number];
export const Category = [...EffectCategory, "unknown"] as const;
export type Category = (typeof Category)[number];
export const Confidence = ["high", "medium", "low"] as const;
export type Confidence = (typeof Confidence)[number];

/** Semantic identities are constructed once at analysis boundaries. */
export type Brand<Value, Name extends string> = Value & { readonly __brand: Name };
const NonEmptyIdentity = Schema.String.check(Schema.isNonEmpty());
export const FilePathSchema = NonEmptyIdentity.pipe(Schema.brand("FilePath"));
export type FilePath = typeof FilePathSchema.Type;
// Empty names are the explicit module-scope identity used for top-level effects.
export const FunctionNameSchema = Schema.Union([Schema.Literal(""), NonEmptyIdentity]).pipe(Schema.brand("FunctionName"));
export type FunctionName = typeof FunctionNameSchema.Type;
export const FunctionDesignIdSchema = NonEmptyIdentity.pipe(Schema.brand("FunctionDesignId"));
export type FunctionDesignId = typeof FunctionDesignIdSchema.Type;
const decodeFilePath = Schema.decodeUnknownSync(FilePathSchema);
const decodeFunctionName = Schema.decodeUnknownSync(FunctionNameSchema);
const decodeFunctionDesignId = Schema.decodeUnknownSync(FunctionDesignIdSchema);
export const asFunctionDesignId = (file: FilePath, fn: FunctionName): FunctionDesignId =>
  decodeFunctionDesignId(file + "#" + fn);
export type FunctionId = Readonly<{ file: FilePath; fn: FunctionName }>;
export const asFilePath = (value: string): FilePath => decodeFilePath(value);
export const asFunctionName = (value: string): FunctionName => decodeFunctionName(value);
export const functionId = (file: string, fn: string): FunctionId => ({
  file: asFilePath(file),
  fn: asFunctionName(fn),
});

/** A collision-free map key. It is never parsed back. */
export const functionKey = ({ file, fn }: FunctionId) => JSON.stringify([file, fn]);

/** A direct effect discovered in the current function. */
export const DirectSchema = Schema.Struct({
  _tag: Schema.Literal("Direct"),
  fn: FunctionNameSchema,
  primitive: NonEmptyIdentity,
  category: Schema.Literals(EffectCategory),
  confidence: Schema.Literal("high"),
  line: Schema.Number,
  /** Stays with the function that does it: callers do not inherit it. */
  contained: Schema.optionalKey(Schema.Boolean),
});
export type Direct = typeof DirectSchema.Type;

/** A call the analyzer could not follow. */
export const UnresolvedSchema = Schema.Struct({
  _tag: Schema.Literal("Unresolved"),
  fn: FunctionNameSchema,
  callee: NonEmptyIdentity,
  category: Schema.Literal("unknown"),
  confidence: Schema.Literal("low"),
  line: Schema.Number,
});
export type Unresolved = typeof UnresolvedSchema.Type;

/** An effect inherited from a function this one calls. */
export const ViaCallSchema = Schema.Struct({
  _tag: Schema.Literal("Call"),
  fn: FunctionNameSchema,
  target: Schema.Struct({ file: FilePathSchema, fn: FunctionNameSchema }),
  category: Schema.Literals(Category),
  confidence: Schema.Literals(["medium", "low"] as const),
  line: Schema.Number,
});
export type ViaCall = typeof ViaCallSchema.Type;

export type Edge = Direct | Unresolved | ViaCall;

const decodeUnresolved = Schema.decodeUnknownSync(UnresolvedSchema);
export const unresolved = (fn: string, callee: string, line: number): Unresolved =>
  decodeUnresolved({ _tag: "Unresolved", fn, callee, category: "unknown", confidence: "low", line });

/** The flat, printable form of an edge: for reports, policies and baselines. */
export interface Finding { fn: string; primitive: string; category: Category; confidence: Confidence; line: number }

/**
 * Project an edge's structured cause into its printable primitive.
 * Variant-specific knowledge stays in the edge domain instead of leaking into
 * report, policy, and baseline consumers.
 */
export const primitiveOf = (
  edge: Edge,
  file: string,
  showFile: (file: string) => string = (f) => f,
): string =>
  Match.value(edge).pipe(
    Match.tagsExhaustive({
      Direct: ({ primitive }) => primitive,
      Unresolved: ({ callee }) => `${callee}()`,
      Call: ({ target }) =>
        target.file === file ? `${target.fn}()` : `${showFile(target.file)}#${target.fn}()`,
    }),
  );
/** Convert an enriched edge to the flat form used by reports and baselines. */
export const toFinding = (
  edge: Edge,
  file: string,
  showFile: (file: string) => string = (f) => f,
): Finding => ({
  fn: edge.fn,
  primitive: primitiveOf(edge, file, showFile),
  category: edge.category,
  confidence: edge.confidence,
  line: edge.line,
});
