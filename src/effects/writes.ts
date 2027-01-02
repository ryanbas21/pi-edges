// Pure: writes to state a function did not create, and the receiver types that
// can be read straight from syntax.
import ts from "typescript";
import { resolveBinding } from "../bindings/bindings.js";

export type ReceiverKind = "array" | "string" | "date" | "map" | "set" | "promise";

const kindOfTypeName: Readonly<Record<string, ReceiverKind>> = {
  Array: "array", ReadonlyArray: "array", Date: "date", Map: "map", ReadonlyMap: "map",
  Set: "set", ReadonlySet: "set", Promise: "promise",
};

const kindOfType = (type: ts.TypeNode): ReceiverKind | undefined => {
  if (ts.isArrayTypeNode(type) || ts.isTupleTypeNode(type)) return "array";
  if (ts.isTypeOperatorNode(type)) return kindOfType(type.type);
  if (type.kind === ts.SyntaxKind.StringKeyword) return "string";
  if (ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName)) return kindOfTypeName[type.typeName.text];
  return undefined;
};

const kindOfValue = (value: ts.Expression): ReceiverKind | undefined => {
  if (ts.isArrayLiteralExpression(value)) return "array";
  if (ts.isStringLiteralLike(value) || ts.isTemplateExpression(value)) return "string";
  if (ts.isNewExpression(value) && ts.isIdentifier(value.expression)) return kindOfTypeName[value.expression.text];
  return undefined;
};

const declarationOf = (name: ts.Identifier): ts.Node | undefined => {
  const binding = resolveBinding(name.text, name);
  return binding._tag === "Unbound" ? undefined : binding.declaration;
};

const isConstAlias = (declaration: ts.Node): declaration is ts.VariableDeclaration =>
  ts.isVariableDeclaration(declaration) && ts.isVariableDeclarationList(declaration.parent) &&
  (declaration.parent.flags & ts.NodeFlags.Const) !== 0;

/** The built-in type of an identifier, only when an annotation or literal says so. */
const receiverKindOf = (receiver: ts.Expression, seen: Set<ts.Node>): ReceiverKind | undefined => {
  if (!ts.isIdentifier(receiver)) return kindOfValue(receiver);
  const declaration = declarationOf(receiver);
  if (!declaration || seen.has(declaration) ||
    !(ts.isVariableDeclaration(declaration) || ts.isParameter(declaration)) ||
    !ts.isIdentifier(declaration.name)) return undefined;
  seen.add(declaration);
  if (declaration.type) {
    const annotated = kindOfType(declaration.type);
    if (annotated) return annotated;
  }
  const initializer = declaration.initializer;
  if (!initializer) return undefined;
  return kindOfValue(initializer) ??
    (isConstAlias(declaration) ? receiverKindOf(initializer, seen) : undefined);
};

/** The built-in type of an identifier, following simple local aliases. */
export const receiverKind = (receiver: ts.Expression): ReceiverKind | undefined =>
  receiverKindOf(receiver, new Set());

const MUTATORS: Readonly<Record<ReceiverKind, ReadonlySet<string>>> = {
  array: new Set(["push", "pop", "shift", "unshift", "splice", "sort", "reverse", "fill", "copyWithin"]),
  map: new Set(["set", "delete", "clear"]),
  set: new Set(["add", "delete", "clear"]),
  date: new Set(["setDate", "setFullYear", "setHours", "setMilliseconds", "setMinutes", "setMonth", "setSeconds", "setTime", "setUTCDate", "setUTCFullYear", "setUTCHours", "setUTCMilliseconds", "setUTCMinutes", "setUTCMonth", "setUTCSeconds"]),
  string: new Set(),
  promise: new Set(),
};

const READERS: Readonly<Record<ReceiverKind, ReadonlySet<string>>> = {
  array: new Set(["at", "entries", "find", "findIndex", "findLast", "findLastIndex", "keys", "lastIndexOf", "reduceRight", "toReversed", "toSorted", "toSpliced", "values", "with"]),
  string: new Set(["at", "charAt", "charCodeAt", "codePointAt", "lastIndexOf", "localeCompare", "match", "matchAll", "normalize", "padEnd", "padStart", "repeat", "replaceAll", "search", "substring", "trimEnd", "trimStart"]),
  date: new Set(["getDate", "getDay", "getFullYear", "getHours", "getMilliseconds", "getMinutes", "getMonth", "getSeconds", "getTime", "getTimezoneOffset", "getUTCDate", "getUTCDay", "getUTCFullYear", "getUTCHours", "getUTCMonth", "toISOString", "toJSON", "valueOf"]),
  map: new Set(["entries", "get", "has", "keys", "values"]),
  set: new Set(["entries", "has", "keys", "values"]),
  promise: new Set(["catch", "finally", "then"]),
};

export const isTypedRead = (callee: ts.Expression): boolean => {
  if (!ts.isPropertyAccessExpression(callee)) return false;
  const kind = receiverKind(callee.expression);
  return kind !== undefined && READERS[kind].has(callee.name.text);
};

// Callbacks that finish before their caller does, so writing the caller's locals is local.
const SYNCHRONOUS = new Set(["every", "filter", "find", "findIndex", "flatMap", "forEach", "from", "map", "reduce", "some", "sort"]);

const calledAs = (fn: ts.Node): string | undefined =>
  ts.isCallExpression(fn.parent) && fn.parent.arguments.includes(fn as ts.Expression) &&
    ts.isPropertyAccessExpression(fn.parent.expression)
    ? fn.parent.expression.name.text
    : undefined;

const owner = (node: ts.Node): ts.Node | undefined => {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isFunctionLike(current) && !SYNCHRONOUS.has(calledAs(current) ?? "")) return current;
  }
  return undefined;
};

// `xs.reduce((acc, x) => ..., {})`: the accumulator was made for this call.
const isFreshAccumulator = (declaration: ts.ParameterDeclaration): boolean => {
  const fn = declaration.parent;
  if (calledAs(fn) !== "reduce" || fn.parameters[0] !== declaration) return false;
  const seed = (fn.parent as ts.CallExpression).arguments[1];
  return !!seed && (ts.isObjectLiteralExpression(seed) || ts.isArrayLiteralExpression(seed) || ts.isNewExpression(seed));
};

const unwrap = (node: ts.Expression): ts.Expression =>
  ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) || ts.isAsExpression(node) ? unwrap(node.expression) : node;

const root = (node: ts.Expression): ts.Expression => {
  const inner = unwrap(node);
  return ts.isPropertyAccessExpression(inner) || ts.isElementAccessExpression(inner) ? root(inner.expression) : inner;
};

/**
 * Who can see a change to `target`: everyone (`shared`: module state, imports,
 * globals), only whoever handed the value over (`contained`: parameters, closure
 * state, `this`), or nobody (undefined). `through` means the value itself is
 * changed (`xs.sort()`), not the name rebound.
 */
const writeReachFrom = (
  target: ts.Expression,
  through: boolean,
  seen: Set<ts.Node>,
): "shared" | "contained" | undefined => {
  const base = root(target);
  const property = through || unwrap(target) !== base;
  if (base.kind === ts.SyntaxKind.ThisKeyword) {
    for (let current: ts.Node | undefined = target.parent; current; current = current.parent) {
      if (ts.isConstructorDeclaration(current)) return undefined;
      if (ts.isFunctionLike(current) && !ts.isArrowFunction(current)) break;
    }
    return "contained";
  }
  if (!ts.isIdentifier(base) || base.text === "module" || base.text === "exports") return undefined;
  const declaration = declarationOf(base);
  if (declaration && !seen.has(declaration) && isConstAlias(declaration) &&
    ts.isIdentifier(declaration.name) && declaration.initializer && ts.isIdentifier(declaration.initializer)) {
    seen.add(declaration);
    return writeReachFrom(declaration.initializer, true, seen);
  }
  if (!declaration || ts.isImportDeclaration(declaration)) return "shared";
  if (ts.isParameter(declaration)) {
    // Reassigning a parameter is local; changing what it points at is not.
    if (property) return isFreshAccumulator(declaration) ? undefined : "contained";
    return owner(base) !== declaration.parent && owner(base) !== owner(declaration.parent) ? "contained" : undefined;
  }
  if (owner(base) === owner(declaration)) return undefined;
  return owner(declaration) === undefined ? "shared" : "contained";
};

export const writeReach = (target: ts.Expression, through: boolean): "shared" | "contained" | undefined =>
  writeReachFrom(target, through, new Set());

const ASSIGNMENT = (kind: ts.SyntaxKind) =>
  kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;

// `[a, b.c] = pair` writes to each element.
const targets = (node: ts.Expression): ReadonlyArray<ts.Expression> =>
  ts.isArrayLiteralExpression(node) ? node.elements.flatMap((e) => targets(ts.isSpreadElement(e) ? e.expression : e))
    : ts.isObjectLiteralExpression(node) ? node.properties.flatMap((p) =>
        ts.isShorthandPropertyAssignment(p) ? [p.name] : ts.isPropertyAssignment(p) ? targets(p.initializer) : [])
    : [node];

/** What a node writes to, if it is a write at all. */
export const written = (node: ts.Node): ReadonlyArray<ts.Expression> => {
  if (ts.isBinaryExpression(node) && ASSIGNMENT(node.operatorToken.kind)) return targets(node.left);
  if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
    (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)) return [node.operand];
  if (ts.isDeleteExpression(node)) return [node.expression];
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return [];
  const { expression: receiver, name } = node.expression;
  if (ts.isIdentifier(receiver) && receiver.text === "Object" && name.text === "assign") return node.arguments.slice(0, 1);
  const kind = receiverKind(receiver);
  return kind && MUTATORS[kind].has(name.text) ? [receiver] : [];
};
