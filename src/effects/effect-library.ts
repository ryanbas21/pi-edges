// Pure: what Effect-TS syntax means for edges. An Effect value only describes
// work, so the edge is where it is run.
import ts from "typescript";
import type { EffectCategory } from "./edge.js";

/** Local name -> Effect module it refers to, e.g. `FX` -> `Effect`. */
export type EffectModules = ReadonlyMap<string, string>;

const FROM_EFFECT = /^(?:effect|@effect\/platform(?:-[\w-]+)?)(?:\/|$)/;

export const effectModules = (file: ts.SourceFile): EffectModules =>
  new Map(
    file.statements.flatMap((s): Array<readonly [string, string]> => {
      if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier)) return [];
      const specifier = s.moduleSpecifier.text;
      const clause = s.importClause;
      const bindings = clause?.namedBindings;
      if (!FROM_EFFECT.test(specifier) || !bindings || clause.phaseModifier === ts.SyntaxKind.TypeKeyword) return [];
      if (ts.isNamespaceImport(bindings)) return [[bindings.name.text, specifier === "effect" ? "Effect" : specifier.split("/").at(-1)!]];
      return bindings.elements
        .filter((e) => !e.isTypeOnly)
        .map((e) => [e.name.text, (e.propertyName ?? e.name).text] as const);
    }),
  );

const RUN = /^run(?:Promise|Sync|Fork|Callback)/;

// Modules whose callbacks wait for a run. `Array.map` and friends are not here:
// they call back immediately.
const DEFERRING = new Set(["Effect", "Stream", "Sink", "Channel", "Layer"]);

const leftmost = (node: ts.Expression): ts.Identifier | undefined =>
  ts.isIdentifier(node) ? node
    : ts.isPropertyAccessExpression(node) || ts.isCallExpression(node) ? leftmost(node.expression)
    : undefined;

export const isDeferringCall = (node: ts.Node, modules: EffectModules): boolean =>
  ts.isCallExpression(node) && DEFERRING.has(modules.get(leftmost(node.expression)?.text ?? "") ?? "");

/** Whether a node sits in a callback that only executes when an Effect is run. */
export const isDeferred = (node: ts.Node, modules: EffectModules): boolean => {
  for (let current = node; current.parent; current = current.parent) {
    if (!ts.isFunctionLike(current)) continue;
    // Step out of `{ try: () => ... }` and `[() => ...]` to the call receiving it.
    let argument: ts.Node = current;
    while (ts.isPropertyAssignment(argument.parent) || ts.isObjectLiteralExpression(argument.parent) ||
      ts.isArrayLiteralExpression(argument.parent)) argument = argument.parent;
    // A method shorthand's parent is the object literal itself, covered above.
    if (isDeferringCall(argument.parent, modules)) return true;
  }
  return false;
};

const isManagedRuntime = (expression: ts.Expression, modules: EffectModules): boolean =>
  ts.isCallExpression(expression) && ts.isPropertyAccessExpression(expression.expression) &&
  expression.expression.name.text === "make" && ts.isIdentifier(expression.expression.expression) &&
  modules.get(expression.expression.expression.text) === "ManagedRuntime";

/** Values whose `run*` members execute Effects: `ManagedRuntime.make(...)`. */
export const runtimeSource = (modules: EffectModules) => (expression: ts.Expression): true | undefined =>
  isManagedRuntime(expression, modules) || undefined;

/** `run` when `Module.member` (or `runtime.member`) executes an Effect. */
export const runMember = (
  expression: ts.PropertyAccessExpression,
  modules: EffectModules,
  isRuntime: (receiver: ts.Expression) => boolean,
): EffectCategory | undefined => {
  const member = expression.name.text;
  const receiver = expression.expression;
  const module = ts.isIdentifier(receiver) ? modules.get(receiver.text) : undefined;
  if (member === "runMain" && module !== undefined) return "run";
  if (!RUN.test(member)) return undefined;
  return module === "Effect" || isRuntime(receiver) ? "run" : undefined;
};

/** Local names of `run*` functions imported directly from `effect/Effect`. */
export const runImports = (file: ts.SourceFile): ReadonlyArray<string> =>
  file.statements.flatMap((s) => {
    if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier) || s.moduleSpecifier.text !== "effect/Effect") return [];
    const bindings = s.importClause?.namedBindings;
    return bindings && ts.isNamedImports(bindings)
      ? bindings.elements.filter((e) => RUN.test((e.propertyName ?? e.name).text)).map((e) => e.name.text)
      : [];
  });
