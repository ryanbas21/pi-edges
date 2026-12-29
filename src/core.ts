import ts from "typescript";
import { type Call, taint } from "./graph.js";
import { unresolved } from "./link.js";
import { type Export, type Import, namedExports, namedImports } from "./modules.js";
import { effectImports, isPure, rootName } from "./pure.js";

export const Category = ["network", "fs", "process", "clock", "random", "timer", "storage", "dom", "console", "unknown"] as const;
export type Category = (typeof Category)[number];

export interface Edge { fn: string; primitive: string; category: Category; line: number }

// How a name must be used to count: call `x()`, member `a.b`, any `root.*`,
// argument-less `new X()`, or anything imported from a module.
type Use = "call" | "member" | "root" | "construct" | "module";

const rules = (use: Use, category: Category, ...names: string[]) =>
  names.map((name) => [`${use}:${name}`, category] as const);

const RULES: ReadonlyMap<string, Category> = new Map([
  ...rules("call", "network", "fetch"),
  ...rules("call", "timer", "setTimeout", "setInterval", "queueMicrotask"),
  ...rules("member", "clock", "Date.now", "performance.now"),
  ...rules("member", "random", "Math.random", "crypto.randomUUID", "crypto.getRandomValues"),
  ...rules("member", "process", "process.env", "process.exit"),
  ...rules("root", "console", "console"),
  ...rules("root", "storage", "localStorage", "sessionStorage", "indexedDB"),
  ...rules("root", "dom", "document"),
  ...rules("construct", "clock", "Date"),
  ...rules("module", "fs", "fs", "fs/promises"),
  ...rules("module", "process", "child_process"),
  ...rules("module", "network", "net", "http", "https", "dns"),
]);

type Imports = ReadonlyMap<string, Category>;

const importedEffects = (file: ts.SourceFile): Imports => {
  const names = new Map<string, Category>();
  for (const s of file.statements) {
    if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier)) continue;
    const clause = s.importClause;
    const category = RULES.get(`module:${s.moduleSpecifier.text.replace(/^node:/, "")}`);
    if (!category || !clause || clause.phaseModifier === ts.SyntaxKind.TypeKeyword) continue;
    if (clause.name) names.set(clause.name.text, category);
    const b = clause.namedBindings;
    if (b && ts.isNamespaceImport(b)) names.set(b.name.text, category);
    if (b && ts.isNamedImports(b)) b.elements.filter((e) => !e.isTypeOnly).forEach((e) => names.set(e.name.text, category));
  }
  return names;
};

// The name a node adds to the scope path. Anonymous callbacks add none,
// so their effects count toward the enclosing function.
const scopeName = (node: ts.Node, file: ts.SourceFile): string | undefined => {
  const scopes = ts.isFunctionLike(node) || ts.isClassLike(node);
  if (!scopes && !ts.isObjectLiteralExpression(node)) return undefined;
  if (ts.isConstructorDeclaration(node)) return "constructor";
  if ((ts.isFunctionLike(node) || ts.isClassLike(node)) && node.name) return node.name.getText(file);
  // `const x = Effect.gen(function* () {})` names the generator `x`.
  let p: ts.Node = node.parent;
  if (ts.isCallExpression(p) && effectImports(file).has(rootName(p.expression) ?? "")) {
    while (ts.isCallExpression(p)) p = p.parent;
  }
  return ts.isVariableDeclaration(p) || ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p)
    ? p.name.getText(file)
    : undefined;
};

interface Visit { node: ts.Node; scope: ReadonlyArray<string> }

// Every value-level node with its enclosing names, outermost first.
function* walk(node: ts.Node, file: ts.SourceFile, outer: ReadonlyArray<string> = []): Generator<Visit> {
  if (ts.isTypeNode(node) || ts.isImportDeclaration(node)) return;
  const name = scopeName(node, file);
  const scope = name === undefined ? outer : [...outer, name];
  yield { node, scope };
  for (const child of node.getChildren(file)) yield* walk(child, file, scope);
}

type Match = Pick<Edge, "primitive" | "category">;

const match = (primitive: string, category: Category | undefined): Match | undefined =>
  category && { primitive, category };

const matchNode = (node: ts.Node, file: ts.SourceFile, imported: Imports): Match | undefined => {
  if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
    const root = node.expression.text;
    const full = `${root}.${node.name.text}`;
    return match(full, RULES.get(`member:${full}`) ?? RULES.get(`root:${root}`) ?? imported.get(root));
  }
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
    const name = node.expression.text;
    return match(name, RULES.get(`call:${name}`) ?? imported.get(name));
  }
  if (ts.isNewExpression(node) && !node.arguments?.length) {
    const name = node.expression.getText(file);
    return match(`new ${name}()`, RULES.get(`construct:${name}`));
  }
  return undefined;
};

const qualified = (scope: ReadonlyArray<string>) => scope.join(".") || "<module>";

// Names a node may be calling: a call, `new`, or a function passed as an argument.
const referenced = (node: ts.Node): ReadonlyArray<ts.Expression> =>
  ts.isCallExpression(node) || ts.isNewExpression(node)
    ? [node.expression, ...(node.arguments ?? []).filter(ts.isIdentifier)]
    : [];

// Resolve a reference to a function defined in this file, or nothing.
const resolveLocal = (
  ref: ts.Expression,
  scope: ReadonlyArray<string>,
  functions: ReadonlySet<string>,
  containers: ReadonlySet<string>,
): string | undefined => {
  if (ts.isIdentifier(ref)) {
    // Innermost first. Class and object members are not in lexical scope.
    for (let depth = scope.length; depth >= 0; depth--) {
      const prefix = scope.slice(0, depth);
      if (containers.has(prefix.join("."))) continue;
      const name = [...prefix, ref.text].join(".");
      if (functions.has(name)) return name;
      if (containers.has(name) && functions.has(`${name}.constructor`)) return `${name}.constructor`;
    }
    return undefined;
  }
  if (!ts.isPropertyAccessExpression(ref)) return undefined;
  const member = ref.name.text;
  if (ref.expression.kind === ts.SyntaxKind.ThisKeyword) {
    const depth = scope.findLastIndex((_, i) => containers.has(scope.slice(0, i + 1).join(".")));
    const name = [...scope.slice(0, depth + 1), member].join(".");
    return depth >= 0 && functions.has(name) ? name : undefined;
  }
  const name = `${ref.expression.getText()}.${member}`;
  return functions.has(name) ? name : undefined;
};

// What one file contributes to the graph: its own effects and its outgoing calls.
export interface Facts {
  edges: ReadonlyArray<Edge>;
  calls: ReadonlyArray<Call>;
  // Calls to imported names, resolved once the other files are known.
  pending: ReadonlyArray<{ from: string; local: string; line: number }>;
  imports: ReadonlyArray<Import>;
  exports: ReadonlyArray<Export>;
}

// One file on its own: imported calls stay unknown.
export const edgesOf = ({ edges, calls, pending }: Facts): Edge[] => {
  const found = [...edges, ...pending.map((p) => unresolved(p.from, p.local, p.line))];
  return [...found, ...taint(found, calls)];
};

export const findEdges = (path: string, source: string): Edge[] => edgesOf(analyze(path, source));

export const analyze = (path: string, source: string): Facts => {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const imported = importedEffects(file);
  const effect = effectImports(file);
  const visits = Array.from(walk(file, file));
  const lineOf = (node: ts.Node) => file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;

  const functions = new Set<string>();
  const containers = new Set<string>();
  for (const { node, scope } of visits) {
    if (scopeName(node, file) === undefined) continue;
    if (ts.isClassLike(node) || ts.isObjectLiteralExpression(node)) containers.add(qualified(scope));
    else if ("body" in node && node.body) functions.add(qualified(scope));
  }

  const direct = visits.flatMap(({ node, scope }) => {
    const found = matchNode(node, file, imported);
    return found ? [{ fn: qualified(scope), ...found, line: lineOf(node) }] : [];
  });
  const calls: Call[] = visits.flatMap(({ node, scope }) =>
    referenced(node).flatMap((ref) => {
      const to = resolveLocal(ref, scope, functions, containers);
      return to ? [{ from: qualified(scope), to, line: lineOf(node) }] : [];
    }),
  );
  // Effect modules and the Effect library are already accounted for.
  const imports = namedImports(file).filter((i) => !imported.has(i.local) && !effect.has(i.local));
  const locals = new Set(imports.map((i) => i.local));
  const isImported = (ref: ts.Expression): ref is ts.Identifier =>
    ts.isIdentifier(ref) && locals.has(ref.text) && !resolveLocal(ref, [], functions, containers);
  const pending = visits.flatMap(({ node, scope }) =>
    referenced(node).filter(isImported).map((ref) => ({ from: qualified(scope), local: ref.text, line: lineOf(node) })),
  );

  // Calls we cannot account for. Recorded so "no edges" means something.
  const unknown = visits.flatMap(({ node, scope }): Edge[] => {
    if (!ts.isCallExpression(node) && !ts.isNewExpression(node)) return [];
    const callee = node.expression;
    const known =
      ts.isFunctionExpression(callee) || ts.isArrowFunction(callee) || ts.isParenthesizedExpression(callee) ||
      matchNode(node, file, imported) || matchNode(callee, file, imported) ||
      resolveLocal(callee, scope, functions, containers) || isImported(callee) || isPure(callee, ts.isNewExpression(node)) || effect.has(rootName(callee) ?? "");
    if (known) return [];
    const primitive = `${callee.getText(file).replace(/\s+/g, "").slice(0, 40)}()`;
    return [{ fn: qualified(scope), primitive, category: "unknown", line: lineOf(node) }];
  });
  return { edges: [...direct, ...unknown], calls, pending, imports, exports: namedExports(file) };
};

// Keyed on function + primitive, so moving lines around is not a regression.
export const newEdges = (before: ReadonlyArray<Edge>, after: ReadonlyArray<Edge>): Edge[] => {
  const seen = new Set(before.map((e) => `${e.fn}|${e.primitive}`));
  return after.filter((e) => !seen.has(`${e.fn}|${e.primitive}`));
};

export const report = (path: string, edges: ReadonlyArray<Edge>): string =>
  edges.map((e) => `${path}:${e.line} ${e.fn} -> ${e.primitive} [${e.category}]`).join("\n");
