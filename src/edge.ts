// Parse, don't validate: what the analyzer learns stays in the type. Nothing here
// is ever recovered by taking a display string apart again.
export const EffectCategory = ["network", "fs", "process", "clock", "random", "timer", "storage", "dom", "console"] as const;
export type EffectCategory = (typeof EffectCategory)[number];
export const Category = [...EffectCategory, "unknown"] as const;
export type Category = (typeof Category)[number];
export const Confidence = ["high", "medium", "low"] as const;
export type Confidence = (typeof Confidence)[number];

export interface FunctionId { readonly file: string; readonly fn: string }

/** A collision-free map key. It is never parsed back. */
export const functionKey = ({ file, fn }: FunctionId) => JSON.stringify([file, fn]);

interface Located { fn: string; line: number }

/** An effect primitive or configured import, used right here. */
export interface Direct extends Located { _tag: "Direct"; primitive: string; category: EffectCategory; confidence: "high" }
/** A call the analyzer could not follow. */
export interface Unresolved extends Located { _tag: "Unresolved"; callee: string; category: "unknown"; confidence: "low" }
/** Inherited from a function this one calls. */
export interface ViaCall extends Located { _tag: "Call"; target: FunctionId; category: Category; confidence: "medium" | "low" }

export type Edge = Direct | Unresolved | ViaCall;

export const unresolved = (fn: string, callee: string, line: number): Unresolved =>
  ({ _tag: "Unresolved", fn, callee, category: "unknown", confidence: "low", line });

/** The flat, printable form of an edge: for reports, policies and baselines. */
export interface Finding { fn: string; primitive: string; category: Category; confidence: Confidence; line: number }

export const toFinding = (edge: Edge, file: string, showFile: (file: string) => string = (f) => f): Finding => {
  const { fn, category, confidence, line } = edge;
  const primitive = edge._tag === "Direct" ? edge.primitive
    : edge._tag === "Unresolved" ? `${edge.callee}()`
    : edge.target.file === file ? `${edge.target.fn}()`
    : `${showFile(edge.target.file)}#${edge.target.fn}()`;
  return { fn, primitive, category, confidence, line };
};
