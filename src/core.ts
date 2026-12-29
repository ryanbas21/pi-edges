import ts from "typescript";
import { type Call, taint } from "./graph.js";
import { unresolved } from "./link.js";
import { type Export, type Import, namedExports, namedImports } from "./modules.js";
import { effectImports, isPure, rootName } from "./pure.js";

export const Category = ["network", "fs", "process", "clock", "random", "timer", "storage", "dom", "console", "unknown"] as const;
export type Category = (typeof Category)[number];
export const Confidence = ["high", "medium", "low"] as const;
export type Confidence = (typeof Confidence)[number];

export interface Edge { fn: string; primitive: string; category: Category; confidence: Confidence; line: number }

export interface EffectRule {
  module: string;
  imports?: ReadonlyArray<string>;
  category: Category;
}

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
  ...rules("root", "dom", "document", "navigator", "location"),
  ...rules("construct", "clock", "Date"),
  ...rules("module", "fs", "fs", "fs/promises"),
  ...rules("module", "process", "child_process", "os", "worker_threads", "readline"),
  ...rules("module", "timer", "timers", "timers/promises"),
  ...rules("module", "random", "crypto"),
  ...rules("module", "network", "net", "http", "https", "dns", "tls", "undici", "axios", "got", "ky", "node-fetch", "cross-fetch", "graphql-request", "superagent", "@apollo/client"),
  ...rules("module", "storage", "@prisma/client", "pg", "postgres", "mysql2", "mysql", "mongodb", "mongoose", "ioredis", "redis", "better-sqlite3", "sqlite3", "@elastic/elasticsearch"),
  ...rules("construct", "network", "WebSocket", "XMLHttpRequest", "EventSource"),
]);

type Imports = ReadonlyMap<string, Category>;

const importedEffects = (file: ts.SourceFile, registry: ReadonlyArray<EffectRule>): Imports => {
  const names = new Map<string, Category>();
  for (const s of file.statements) {
    if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier)) continue;
    const clause = s.importClause;
    if (!clause || clause.phaseModifier === ts.SyntaxKind.TypeKeyword) continue;
    const specifier = s.moduleSpecifier.text;
    const custom = registry.find((rule) => rule.module === specifier);
    const category = RULES.get(`module:${specifier.replace(/^node:/, "")}`) ??
      (specifier.startsWith("@aws-sdk/client-") || specifier.startsWith("@google-cloud/") ? "network" : undefined) ??
      custom?.category;
    if (!category) continue;
    const allows = (name: string) => custom?.imports === undefined || custom.imports.includes(name);
    if (clause.name && allows("default")) names.set(clause.name.text, category);
    const bindings = clause.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings) && allows("*")) names.set(bindings.name.text, category);
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        const importedName = (element.propertyName ?? element.name).text;
        if (!element.isTypeOnly && allows(importedName)) names.set(element.name.text, category);
      }
    }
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

type Match = Pick<Edge, "primitive" | "category" | "confidence">;

const match = (primitive: string, category: Category | undefined, confidence: Confidence = "high"): Match | undefined =>
  category && { primitive, category, confidence };

const bindingHas = (binding: ts.BindingName, name: string): boolean => {
  if (ts.isIdentifier(binding)) return binding.text === name;
  return binding.elements.some((element) => ts.isBindingElement(element) && bindingHas(element.name, name));
};

// Conservative lexical shadow check for ambient APIs. Prefer an unknown edge to
// falsely attributing a local function or parameter to a browser/Node global.
const isShadowed = (name: string, node: ts.Node, file: ts.SourceFile): boolean => {
  const topLevel = file.statements.some((statement) => {
    if (ts.isImportDeclaration(statement)) {
      const clause = statement.importClause;
      if (!clause || clause.isTypeOnly) return false;
      const bindings = clause.namedBindings;
      return clause.name?.text === name ||
        (!!bindings && ts.isNamespaceImport(bindings) && bindings.name.text === name) ||
        (!!bindings && ts.isNamedImports(bindings) &&
          bindings.elements.some((element) => !element.isTypeOnly && element.name.text === name));
    }
    if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement))
      return statement.name?.text === name;
    return ts.isVariableStatement(statement) &&
      statement.declarationList.declarations.some((declaration) => bindingHas(declaration.name, name));
  });
  if (topLevel) return true;

  for (let current: ts.Node | undefined = node; current && current !== file; current = current.parent) {
    if (!ts.isFunctionLike(current)) continue;
    if (current.parameters.some((parameter) => bindingHas(parameter.name, name))) return true;
    const body = (current as ts.Node & { body?: ts.Node }).body;
    if (!body) continue;
    let found = false;
    const visit = (child: ts.Node) => {
      if (found) return;
      if (child !== body && (ts.isFunctionLike(child) || ts.isClassLike(child))) {
        if ((ts.isFunctionDeclaration(child) || ts.isClassDeclaration(child)) && child.name?.text === name) found = true;
        return;
      }
      if (ts.isVariableDeclaration(child) && bindingHas(child.name, name)) found = true;
      if ((ts.isFunctionDeclaration(child) || ts.isClassDeclaration(child)) && child.name?.text === name) found = true;
      ts.forEachChild(child, visit);
    };
    visit(body);
    if (found) return true;
  }
  return false;
};

const propertyCategory = (full: string, importedCategory: Category | undefined): Category | undefined => {
  const parts = full.split(".");
  for (let end = parts.length; end > 0; end--) {
    const prefix = parts.slice(0, end).join(".");
    const category = RULES.get(`member:${prefix}`) ?? RULES.get(`root:${prefix}`);
    if (category) return category;
  }
  return importedCategory;
};

const matchNode = (node: ts.Node, file: ts.SourceFile, imported: Imports): Match | undefined => {
  if (ts.isPropertyAccessExpression(node)) {
    if (ts.isPropertyAccessExpression(node.parent)) return undefined;
    const raw = node.getText(file);
    const full = raw.replace(/^(?:globalThis|window)\./, "");
    if ((raw.startsWith("globalThis.") && isShadowed("globalThis", node, file)) || (raw.startsWith("window.") && isShadowed("window", node, file))) return undefined;
    const root = full.split(".")[0]!;
    const importedCategory = imported.get(root);
    if (!importedCategory && isShadowed(root, node, file)) return undefined;
    return match(full, propertyCategory(full, importedCategory));
  }
  if (ts.isCallExpression(node)) {
    const raw = node.expression.getText(file);
    const callee = raw.replace(/^(?:globalThis|window)\./, "");
    if ((raw.startsWith("globalThis.") && isShadowed("globalThis", node, file)) || (raw.startsWith("window.") && isShadowed("window", node, file))) return undefined;
    const root = callee.split(".")[0]!;
    const importedCategory = imported.get(root);
    if (!importedCategory && isShadowed(root, node, file)) return undefined;
    const callCategory = RULES.get(`call:${callee}`);
    if (callCategory) return match(callee, callCategory);
    // Named imports are calls through identifiers; namespace member effects
    // were already recorded on the PropertyAccessExpression above.
    return ts.isIdentifier(node.expression) && importedCategory ? match(callee, importedCategory) : undefined;
  }
  if (ts.isNewExpression(node)) {
    const name = node.expression.getText(file);
    const importedCategory = imported.get(name);
    if (!importedCategory && isShadowed(name, node, file)) return undefined;
    const category = RULES.get(`construct:${name}`) ?? importedCategory;
    if (!category || (name === "Date" && node.arguments?.length)) return undefined;
    return match(`new ${name}()`, category);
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

export const analyze = (path: string, source: string, registry: ReadonlyArray<EffectRule> = []): Facts => {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const imported = importedEffects(file, registry);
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
    return [{ fn: qualified(scope), primitive, category: "unknown", confidence: "low", line: lineOf(node) }];
  });
  return { edges: [...direct, ...unknown], calls, pending, imports, exports: namedExports(file) };
};

// Keyed on function + primitive, so moving lines around is not a regression.
export const newEdges = (before: ReadonlyArray<Edge>, after: ReadonlyArray<Edge>): Edge[] => {
  const seen = new Set(before.map((e) => `${e.fn}|${e.primitive}`));
  return after.filter((e) => !seen.has(`${e.fn}|${e.primitive}`));
};

export const report = (path: string, edges: ReadonlyArray<Edge>): string =>
  edges.map((e) => `${path}:${e.line} ${e.fn} -> ${e.primitive} [${e.category}/${e.confidence}]`).join("\n");
