import ts from "typescript";
import { boundValue, loadedModule, type Source } from "./bindings.js";
import { effectMember, effectModules, isPathService, serviceCategory, type EffectModules } from "./effect-library.js";
import { taint } from "./graph.js";
import { functionId, type Category, type Direct, type EffectCategory, type Edge, type Finding, toFinding, type Unresolved, unresolved } from "./edge.js";
import { type Export, type Import, namedExports, namedImports } from "./modules.js";
import { effectImports, isPure, rootName } from "./pure.js";

export * from "./edge.js";

export interface EffectRule {
  module: string;
  imports?: ReadonlyArray<string>;
  category: EffectCategory;
}

// How a name must be used to count: call `x()`, member `a.b`, any `root.*`,
// argument-less `new X()`, or anything imported from a module.
type Use = "call" | "member" | "root" | "construct" | "module";

const rules = (use: Use, category: EffectCategory, ...names: string[]) =>
  names.map((name) => [`${use}:${name}`, category] as const);

const RULES: ReadonlyMap<string, EffectCategory> = new Map([
  ...rules("call", "network", "fetch"),
  ...rules("call", "timer", "setTimeout", "setInterval", "queueMicrotask"),
  ...rules("member", "clock", "Date.now", "performance.now"),
  ...rules("member", "random", "Math.random", "crypto.randomUUID", "crypto.getRandomValues"),
  ...rules("member", "process", "process.env", "process.exit", "process.cwd", "process.chdir", "process.argv", "process.kill", "process.exitCode", "process.stdin"),
  ...rules("member", "console", "process.stdout", "process.stderr"),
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

type Imports = ReadonlyMap<string, EffectCategory>;

// The rule covering a module, and the custom rule's export allowlist if it has one.
const moduleRule = (specifier: string, registry: ReadonlyArray<EffectRule>) => {
  const custom = registry.find((rule) => rule.module === specifier);
  const category = RULES.get(`module:${specifier.replace(/^node:/, "")}`) ??
    (specifier.startsWith("@aws-sdk/client-") || specifier.startsWith("@google-cloud/") ? "network" : undefined) ??
    custom?.category;
  return category && {
    category,
    allows: (name: string) => custom?.imports === undefined || custom.imports.includes(name),
  };
};

// Values that carry effects: `require("fs")`, `await import("fs")` and Effect services.
const effectSource = (registry: ReadonlyArray<EffectRule>, modules: EffectModules): Source => (expression) => {
  const specifier = loadedModule(expression);
  return specifier === undefined
    ? serviceCategory(expression, modules)
    : moduleRule(specifier, registry)?.category;
};

const importedEffects = (file: ts.SourceFile, registry: ReadonlyArray<EffectRule>): Imports => {
  const names = new Map<string, EffectCategory>();
  for (const s of file.statements) {
    if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier)) continue;
    const clause = s.importClause;
    if (!clause || clause.phaseModifier === ts.SyntaxKind.TypeKeyword) continue;
    const rule = moduleRule(s.moduleSpecifier.text, registry);
    if (!rule) continue;
    const { category, allows } = rule;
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

type Match = Pick<Direct, "primitive" | "category" | "confidence">;

const match = (primitive: string, category: EffectCategory | undefined): Match | undefined =>
  category && { primitive, category, confidence: "high" };

const bindingHas = (binding: ts.BindingName, name: string): boolean => {
  if (ts.isIdentifier(binding)) return binding.text === name;
  return binding.elements.some((element) => ts.isBindingElement(element) && bindingHas(element.name, name));
};

/** Find whether a lexical scope declares a value with this name. */
const scopeDeclares = (scope: ts.Node, name: string): boolean => {
  let found = false;
  const visit = (node: ts.Node) => {
    if (found) return;
    if (ts.isVariableDeclaration(node) && bindingHas(node.name, name)) return void (found = true);
    if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isEnumDeclaration(node)) &&
      node.name?.text === name) return void (found = true);
    if (node !== scope && (ts.isFunctionLike(node) || ts.isClassLike(node))) return;
    // let/const do not bind outside their containing lexical block.
    if (node !== scope && ts.isBlock(node) && !ts.isSourceFile(scope) && !ts.isFunctionLike(scope)) return;
    ts.forEachChild(node, visit);
  };
  visit(scope);
  return found;
};

interface BodyContainer { readonly body: ts.Node | undefined }

const hasBody = (node: ts.Node): node is ts.Node & BodyContainer => "body" in node;

// Match declarations against the actual lexical scope at the reference. A
// sibling block or an unrelated nested function must not hide a platform API.
const isShadowed = (name: string, node: ts.Node): boolean => {
  for (let current: ts.Node | undefined = node; current; current = current.parent) {
    if (ts.isParameter(current) || ts.isBindingElement(current) || ts.isCatchClause(current)) {
      const binding = ts.isCatchClause(current) ? current.variableDeclaration?.name : current.name;
      if (binding && bindingHas(binding, name)) return true;
    }
    if (ts.isFunctionLike(current)) {
      if (current.parameters.some((parameter) => bindingHas(parameter.name, name)) ||
        ((ts.isFunctionExpression(current) || ts.isClassExpression(current)) && current.name?.text === name)) return true;
      if (hasBody(current) && current.body && scopeDeclares(current.body, name)) return true;
    }
    if (ts.isBlock(current) || ts.isCaseBlock(current) || ts.isSourceFile(current)) {
      if (scopeDeclares(current, name)) return true;
    }
    if ((ts.isForStatement(current) || ts.isForInStatement(current) || ts.isForOfStatement(current)) &&
      current.initializer !== undefined && ts.isVariableDeclarationList(current.initializer) &&
      current.initializer.declarations.some((declaration) => bindingHas(declaration.name, name))) return true;
    if (ts.isSourceFile(current)) break;
  }
  return false;
};

const propertyCategory = (full: string, importedCategory: EffectCategory | undefined): EffectCategory | undefined => {
  const parts = full.split(".");
  for (let end = parts.length; end > 0; end--) {
    const prefix = parts.slice(0, end).join(".");
    const category = RULES.get(`member:${prefix}`) ?? RULES.get(`root:${prefix}`);
    if (category) return category;
  }
  return importedCategory;
};

const matchNode = (node: ts.Node, file: ts.SourceFile, imported: Imports, source: Source, modules: EffectModules): Match | undefined => {
  if (ts.isYieldExpression(node) && node.expression && ts.isPropertyAccessExpression(node.expression)) {
    const acquired = serviceCategory(node, modules);
    if (acquired) return match(node.expression.getText(file), acquired);
  }
  if (ts.isPropertyAccessExpression(node)) {
    // Checked before the parent: `FileSystem.FileSystem.pipe(...)` still asks for the service.
    const fromEffect = effectMember(node, modules);
    if (fromEffect) return match(node.getText(file), fromEffect);
    if (ts.isPropertyAccessExpression(node.parent)) return undefined;
    const raw = node.getText(file);
    const full = raw.replace(/^(?:globalThis|window)\./, "");
    if ((raw.startsWith("globalThis.") && isShadowed("globalThis", node)) || (raw.startsWith("window.") && isShadowed("window", node))) return undefined;
    const root = full.split(".")[0]!;
    // `require("fs").readFileSync` has no name to look up.
    const inline = source(node.expression);
    if (inline) return match(full.replace(/\s+/g, ""), inline);
    // Only a plain dotted name: in `fs.stat(x).pipe` the effect is `fs.stat`.
    const bound = /^[\w$.?]+$/.test(full) ? boundValue(root, node, source) : undefined;
    if (bound) return match(full, bound);
    const importedCategory = imported.get(root);
    if (!importedCategory && isShadowed(root, node)) return undefined;
    return match(full, propertyCategory(full, importedCategory));
  }
  if (ts.isCallExpression(node)) {
    const raw = node.expression.getText(file);
    const callee = raw.replace(/^(?:globalThis|window)\./, "");
    if ((raw.startsWith("globalThis.") && isShadowed("globalThis", node)) || (raw.startsWith("window.") && isShadowed("window", node))) return undefined;
    const root = callee.split(".")[0]!;
    // A destructured `const { execSync } = require("child_process")`.
    const bound = ts.isIdentifier(node.expression) ? boundValue(root, node, source) : undefined;
    if (bound) return match(callee, bound);
    const importedCategory = imported.get(root);
    if (importedCategory ? isShadowed(root, node) : !RULES.has(`call:${callee}`) || isShadowed(root, node)) return undefined;
    const callCategory = RULES.get(`call:${callee}`);
    if (callCategory) return match(callee, callCategory);
    // Named imports are calls through identifiers; namespace member effects
    // were already recorded on the PropertyAccessExpression above.
    return ts.isIdentifier(node.expression) && importedCategory ? match(callee, importedCategory) : undefined;
  }
  if (ts.isNewExpression(node)) {
    const name = node.expression.getText(file);
    const bound = boundValue(name, node, source);
    const importedCategory = bound ?? imported.get(name);
    if (!bound && isShadowed(name, node)) return undefined;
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

// If syntactic names collide, only a declaration that owns the candidate can
// resolve it. This prevents parameters from reaching unrelated globals.
const bindingOwner = (ref: ts.Expression, name: string, file: ts.SourceFile): string | undefined => {
  const owner = (node: ts.Node) => {
    const names: string[] = [];
    for (let current: ts.Node | undefined = node; current; current = current.parent) {
      const scope = scopeName(current, file);
      if (scope !== undefined) names.unshift(scope);
    }
    return names.join(".");
  };
  for (let current: ts.Node | undefined = ref.parent; current; current = current.parent) {
    if (ts.isVariableDeclaration(current) && bindingHas(current.name, name)) return owner(current.parent);
    if (ts.isFunctionLike(current) && current.parameters.some((parameter) => bindingHas(parameter.name, name)))
      return owner(current.parent);
    if ((ts.isFunctionDeclaration(current) || ts.isClassDeclaration(current)) && current.name?.text === name)
      return owner(current.parent);
    if (ts.isCatchClause(current) && current.variableDeclaration?.name && bindingHas(current.variableDeclaration.name, name))
      return owner(current.parent);
    if (ts.isImportDeclaration(current)) {
      const bindings = namedImports(file).find((item) => item.local === name);
      if (bindings) return "";
    }
  }
  return undefined;
};

const parameterShadows = (ref: ts.Expression, name: string): boolean => {
  for (let node = ref.parent; node; node = node.parent) {
    if (ts.isFunctionLike(node) && node.parameters.some((parameter) => bindingHas(parameter.name, name))) return true;
  }
  return false;
};

// Resolve a reference to a function defined in this file, or nothing.
const resolveLocal = (
  ref: ts.Expression,
  scope: ReadonlyArray<string>,
  functions: ReadonlySet<string>,
  containers: ReadonlySet<string>,
  file: ts.SourceFile,
): string | undefined => {
  if (ts.isIdentifier(ref)) {
    if (parameterShadows(ref, ref.text)) return undefined;
    const owner = bindingOwner(ref, ref.text, file);
    const permits = (candidate: string) =>
      owner === undefined || owner === "" || candidate === owner || candidate.startsWith(`${owner}.`);
    if (!permits(ref.text)) return undefined;
    // Innermost first. Class and object members are not in lexical scope.
    for (let depth = scope.length; depth >= 0; depth--) {
      const prefix = scope.slice(0, depth);
      if (containers.has(prefix.join("."))) continue;
      const name = [...prefix, ref.text].join(".");
      if (functions.has(name) && permits(name)) return name;
      if (containers.has(name) && functions.has(`${name}.constructor`) && permits(`${name}.constructor`)) return `${name}.constructor`;
    }
    return undefined;
  }
  if (!ts.isPropertyAccessExpression(ref)) return undefined;
  const root = rootName(ref.expression);
  if (root && parameterShadows(ref, root)) return undefined;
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
  edges: ReadonlyArray<Direct | Unresolved>;
  calls: ReadonlyArray<{ from: string; to: string; line: number }>;
  // Calls to imported names, resolved once the other files are known.
  pending: ReadonlyArray<{ from: string; local: string; line: number; construction?: boolean }>;
  imports: ReadonlyArray<Import>;
  exports: ReadonlyArray<Export>;
}

// One file on its own: imported calls stay unknown.
export const edgesOf = (path: string, { edges, calls, pending }: Facts): Edge[] => {
  const found = [...edges, ...pending.map((p) => unresolved(p.from, p.local, p.line))];
  const inherited = taint(
    found.map((e) => ({ at: functionId(path, e.fn), category: e.category })),
    calls.map((c) => ({ from: functionId(path, c.from), to: functionId(path, c.to), line: c.line })),
  );
  return [...found, ...inherited.map((i) => i.edge)];
};

export const findEdges = (path: string, source: string): Edge[] => edgesOf(path, analyze(path, source));

export const analyze = (path: string, source: string, registry: ReadonlyArray<EffectRule> = []): Facts => {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const imported = importedEffects(file, registry);
  const effect = effectImports(file);
  const modules = effectModules(file);
  const sources = effectSource(registry, modules);
  const visits = Array.from(walk(file, file));
  const lineOf = (node: ts.Node) => file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;

  const functions = new Set<string>();
  const containers = new Set<string>();
  for (const { node, scope } of visits) {
    if (scopeName(node, file) === undefined) continue;
    if (ts.isClassLike(node) || ts.isObjectLiteralExpression(node)) containers.add(qualified(scope));
    else if ("body" in node && node.body) functions.add(qualified(scope));
  }

  const direct = visits.flatMap(({ node, scope }): Direct[] => {
    const found = matchNode(node, file, imported, sources, modules);
    return found ? [{ _tag: "Direct", fn: qualified(scope), ...found, line: lineOf(node) }] : [];
  });
  const calls: Array<Facts["calls"][number]> = visits.flatMap(({ node, scope }) =>
    referenced(node).flatMap((ref) => {
      const to = resolveLocal(ref, scope, functions, containers, file);
      return to ? [{ from: qualified(scope), to, line: lineOf(node) }] : [];
    }),
  );
  // Effect modules and the Effect library are already accounted for.
  const imports = namedImports(file).filter((i) => !imported.has(i.local) && !effect.has(i.local));
  const locals = new Set(imports.map((i) => i.local));
  const isImported = (scope: ReadonlyArray<string>) => (ref: ts.Expression): ref is ts.Identifier =>
    ts.isIdentifier(ref) && locals.has(ref.text) && !resolveLocal(ref, scope, functions, containers, file);
  const pending = visits.flatMap(({ node, scope }) =>
    referenced(node).filter(isImported(scope)).map((ref) => ({
      from: qualified(scope), local: ref.text, line: lineOf(node),
      construction: ts.isNewExpression(node),
    })),
  );

  // Calls we cannot account for. Recorded so "no edges" means something.
  const unknown = visits.flatMap(({ node, scope }): Unresolved[] => {
    if (!ts.isCallExpression(node) && !ts.isNewExpression(node)) return [];
    const callee = node.expression;
    const known =
      ts.isFunctionExpression(callee) || ts.isArrowFunction(callee) || ts.isParenthesizedExpression(callee) ||
      matchNode(node, file, imported, sources, modules) || matchNode(callee, file, imported, sources, modules) || loadedModule(node) !== undefined && sources(node) !== undefined ||
      resolveLocal(callee, scope, functions, containers, file) || isImported(scope)(callee) || boundValue(rootName(callee) ?? "", node, (e) => isPathService(e, modules)) || isPure(callee, ts.isNewExpression(node)) || effect.has(rootName(callee) ?? "");
    if (known) return [];
    const name = callee.getText(file).replace(/\s+/g, "").slice(0, 40);
    return [unresolved(qualified(scope), name, lineOf(node))];
  });
  return { edges: [...direct, ...unknown], calls, pending, imports, exports: namedExports(file) };
};

// Confidence and category matter: resolution improvements are new findings.
export const newEdges = (before: ReadonlyArray<Finding>, after: ReadonlyArray<Finding>): Finding[] =>
  after.filter((edge) =>
    !before.some((previous) =>
      previous.fn === edge.fn && previous.primitive === edge.primitive &&
      previous.category === edge.category && previous.confidence === edge.confidence
    )
  );

export const report = (path: string, edges: ReadonlyArray<Finding>): string =>
  edges.map((e) => `${path}:${e.line} ${e.fn} -> ${e.primitive} [${e.category}/${e.confidence}]`).join("\n");
