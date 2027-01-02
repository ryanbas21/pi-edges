import ts from "typescript";
import * as Schema from "effect/Schema";
import { asBindingName, asModuleSpecifier, BindingNameSchema, ModuleSpecifierSchema, boundValue, loadedModule, resolveBinding, type BindingName, type ModuleSpecifier, type Source } from "../bindings/bindings.js";
import { effectModules, isDeferred, isDeferringCall, runImports, runMember, runtimeSource, type EffectModules } from "../effects/effect-library.js";
import { taint } from "../graph/graph.js";
import { functionId, type Category, DirectSchema, UnresolvedSchema, type Direct, EffectCategory, type Edge, type Finding, toFinding, type Unresolved, unresolved } from "../effects/edge.js";
import { ExportSchema, ImportSchema, type Export, type Import, namedExports, namedImports } from "../modules/modules.js";
import { effectImports, isPure, rootName } from "../effects/pure.js";
import { isTypedRead, writeReach, written } from "../effects/writes.js";

export * from "../effects/edge.js";

export const EffectRuleInputSchema = Schema.Struct({
  module: Schema.String,
  imports: Schema.optionalKey(Schema.Array(Schema.String)),
  category: Schema.Literals(EffectCategory),
});
export type EffectRuleInput = typeof EffectRuleInputSchema.Type;

export const EffectRuleSchema = Schema.Struct({
  module: ModuleSpecifierSchema,
  imports: Schema.optionalKey(Schema.Array(BindingNameSchema)),
  category: Schema.Literals(EffectCategory),
});
export type EffectRule = typeof EffectRuleSchema.Type;

const decodeEffectRule = Schema.decodeUnknownSync(EffectRuleSchema);

/** Parse raw registry values into branded rule identities exactly once. */
export const effectRule = (input: EffectRuleInput | EffectRule): EffectRule =>
  decodeEffectRule(input);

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

type Imports = ReadonlyMap<BindingName, EffectCategory>;

// The rule covering a module, and the custom rule's export allowlist if it has one.
const moduleRule = (specifier: ModuleSpecifier, registry: ReadonlyArray<EffectRule>) => {
  const custom = registry.find((rule) => rule.module === specifier);
  const category = RULES.get(`module:${specifier.replace(/^node:/, "")}`) ??
    (specifier.startsWith("@aws-sdk/client-") || specifier.startsWith("@google-cloud/") ? "network" : undefined) ??
    custom?.category;
  return category && {
    category,
    allows: (name: BindingName) => custom?.imports === undefined || custom.imports.includes(name),
  };
};

// Values that carry effects: `require("fs")` and `await import("fs")`.
const effectSource = (registry: ReadonlyArray<EffectRule>): Source => (expression) => {
  const specifier = loadedModule(expression);
  return specifier === undefined ? undefined : moduleRule(specifier, registry)?.category;
};

const importedEffects = (file: ts.SourceFile, registry: ReadonlyArray<EffectRule>): Imports => {
  const names = new Map<BindingName, EffectCategory>(
    runImports(file).map((name) => [asBindingName(name), "run"] as const),
  );
  for (const s of file.statements) {
    if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier)) continue;
    const clause = s.importClause;
    if (!clause || clause.phaseModifier === ts.SyntaxKind.TypeKeyword) continue;
    const rule = moduleRule(asModuleSpecifier(s.moduleSpecifier.text), registry);
    if (!rule) continue;
    const { category, allows } = rule;
    if (clause.name && allows(asBindingName("default"))) names.set(asBindingName(clause.name.text), category);
    const bindings = clause.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings) && allows(asBindingName("*"))) names.set(asBindingName(bindings.name.text), category);
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        const importedName = (element.propertyName ?? element.name).text;
        if (!element.isTypeOnly && allows(asBindingName(importedName))) names.set(asBindingName(element.name.text), category);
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

type Match = Pick<Direct, "primitive" | "category" | "confidence" | "contained">;

const match = (primitive: string, category: EffectCategory | undefined): Match | undefined =>
  category && { primitive, category, confidence: "high" };

const bindingHas = (binding: ts.BindingName, name: string): boolean => {
  if (ts.isIdentifier(binding)) return binding.text === name;
  return binding.elements.some((element) => ts.isBindingElement(element) && bindingHas(element.name, name));
};

const isShadowed = (name: string, node: ts.Node): boolean =>
  name.length > 0 && resolveBinding(name, node)._tag !== "Unbound";

// An imported identifier is the binding being analyzed, not a local shadow of itself.
const shadowsImported = (name: string, node: ts.Node): boolean => {
  if (name.length === 0) return false;
  const binding = resolveBinding(name, node);
  return binding._tag !== "Unbound" && !(binding._tag === "Declared" && binding.kind === "import");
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

// `process.env.X = ...` and `document.title = ...` already have a category.
const isPlatformGlobal = (target: ts.Expression): boolean => {
  const full = target.getText().replace(/^(?:globalThis|window)\./, "");
  return propertyCategory(full, undefined) !== undefined && !isShadowed(full.split(".")[0]!, target);
};

const mutation = (node: ts.Node): Match | undefined => {
  const reaches = written(node).flatMap((target) => {
    const reach = isPlatformGlobal(target) ? undefined : writeReach(target, ts.isCallExpression(node));
    return reach ? [reach] : [];
  });
  if (reaches.length === 0) return undefined;
  const shown = ts.isCallExpression(node) ? node.expression : node;
  return {
    primitive: shown.getText().replace(/\s+/g, " ").slice(0, 40),
    category: "mutation",
    confidence: "high",
    contained: !reaches.includes("shared"),
  };
};

const matchNode = (node: ts.Node, file: ts.SourceFile, imported: Imports, source: Source, modules: EffectModules): Match | undefined => {
  const write = mutation(node);
  if (write) return write;
  // An ambient effectful function handed to someone else: `urls.map(fetch)`.
  if (ts.isIdentifier(node) && (ts.isCallExpression(node.parent) || ts.isNewExpression(node.parent)) &&
    node.parent.arguments?.includes(node) && !isDeferringCall(node.parent, modules) && !isShadowed(node.text, node)) {
    return match(node.text, RULES.get(`call:${node.text}`));
  }
  // `const { env } = process`
  if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent) && ts.isVariableDeclaration(node.parent.parent)) {
    const from = node.parent.parent.initializer;
    const key = node.propertyName ?? node.name;
    if (!from || !ts.isIdentifier(from) || !ts.isIdentifier(key) || isShadowed(from.text, from)) return undefined;
    const full = `${from.text}.${key.text}`;
    return match(full, propertyCategory(full, undefined));
  }
  // `process["env"]`
  if (ts.isElementAccessExpression(node) && ts.isIdentifier(node.expression) &&
    ts.isStringLiteralLike(node.argumentExpression) && !isShadowed(node.expression.text, node)) {
    const full = `${node.expression.text}.${node.argumentExpression.text}`;
    return match(full, propertyCategory(full, imported.get(asBindingName(node.expression.text))));
  }
  if (ts.isPropertyAccessExpression(node)) {
    // Checked before the parent: `Effect.runPromise.bind(...)` still runs.
    const runtime = runtimeSource(modules);
    const runs = runMember(node, modules, (receiver) =>
      runtime(receiver) ?? boundValue(rootName(receiver) ?? "", node, runtime) ?? false);
    if (runs) return match(node.getText(file).replace(/\s+/g, ""), runs);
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
    const importedCategory = imported.get(asBindingName(root));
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
    const importedCategory = imported.get(asBindingName(root));
    if (importedCategory ? shadowsImported(root, node) : !RULES.has(`call:${callee}`) || isShadowed(root, node)) return undefined;
    const callCategory = RULES.get(`call:${callee}`);
    if (callCategory) return match(callee, callCategory);
    // Named imports are calls through identifiers; namespace member effects
    // were already recorded on the PropertyAccessExpression above.
    return ts.isIdentifier(node.expression) && importedCategory ? match(callee, importedCategory) : undefined;
  }
  if (ts.isNewExpression(node)) {
    const name = node.expression.getText(file);
    const bound = boundValue(name, node, source);
    const importedCategory = bound ?? imported.get(asBindingName(name));
    if (!bound && (importedCategory ? shadowsImported(name, node) : isShadowed(name, node))) return undefined;
    const category = RULES.get(`construct:${name}`) ?? importedCategory;
    if (!category || (name === "Date" && node.arguments?.length)) return undefined;
    return match(`new ${name}()`, category);
  }
  return undefined;
};

const qualified = (scope: ReadonlyArray<string>) => scope.join(".") || "<module>";

// Names a node may be calling: a call, `new`, or a function passed as an argument.
// Arguments to Effect combinators wait for a run, so they are not calls.
const referenced = (node: ts.Node, modules: EffectModules): ReadonlyArray<ts.Expression> =>
  (ts.isCallExpression(node) || ts.isNewExpression(node)) && !isDeferred(node, modules)
    ? [node.expression, ...(isDeferringCall(node, modules) ? [] : (node.arguments ?? []).filter(ts.isIdentifier))]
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
      const bindings = namedImports(file).find((item) => item.local === asBindingName(name));
      if (bindings) return "";
    }
  }
  return undefined;
};

const parameterShadows = (ref: ts.Expression, name: string): boolean => {
  const binding = resolveBinding(name, ref);
  return binding._tag === "Declared" && binding.kind === "parameter";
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
export const FactsSchema = Schema.Struct({
  edges: Schema.Array(Schema.Union([DirectSchema, UnresolvedSchema])),
  functions: Schema.Array(Schema.String),
  calls: Schema.Array(Schema.Struct({
    from: Schema.String,
    to: Schema.String,
    line: Schema.Number,
  })),
  pending: Schema.Array(Schema.Struct({
    from: Schema.String,
    local: Schema.String,
    line: Schema.Number,
    construction: Schema.optionalKey(Schema.Boolean),
    member: Schema.optionalKey(Schema.String),
  })),
  imports: Schema.Array(ImportSchema),
  exports: Schema.Array(ExportSchema),
});
export type Facts = typeof FactsSchema.Type;

export const inheritable = (edge: Edge): boolean => !(edge._tag === "Direct" && edge.contained);

// One file on its own: imported calls stay unknown.
export const edgesOf = (path: string, { edges, calls, pending }: Facts): Edge[] => {
  const found = [...edges, ...pending.map((p) => unresolved(p.from, p.local, p.line))];
  const inherited = taint(
    found.filter(inheritable).map((e) => ({ at: functionId(path, e.fn), category: e.category })),
    calls.map((c) => ({ from: functionId(path, c.from), to: functionId(path, c.to), line: c.line })),
  );
  return [...found, ...inherited.map((i) => i.edge)];
};

export const findEdges = (path: string, source: string): Edge[] => edgesOf(path, analyze(path, source));

export const analyze = (path: string, source: string, registry: ReadonlyArray<EffectRuleInput | EffectRule> = []): Facts => {
  const rules = registry.map((rule) => effectRule(rule));
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const imported = importedEffects(file, rules);
  const effect = effectImports(file);
  const modules = effectModules(file);
  const sources = effectSource(rules);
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
    // Deferred work is not an edge. A run nested inside it still is.
    return found && (found.category === "run" || !isDeferred(node, modules)) ? [Schema.decodeUnknownSync(DirectSchema)({ _tag: "Direct", fn: qualified(scope), ...found, line: lineOf(node) })] : [];
  });
  const calls: Array<Facts["calls"][number]> = visits.flatMap(({ node, scope }) =>
    referenced(node, modules).flatMap((ref) => {
      const to = resolveLocal(ref, scope, functions, containers, file);
      return to ? [{ from: qualified(scope), to, line: lineOf(node) }] : [];
    }),
  );
  // Effect modules and the Effect library are already accounted for.
  const imports = namedImports(file).filter((i) => !imported.has(asBindingName(i.local)) && !effect.has(i.local));
  const locals = new Set(imports.map((i) => i.local));
  const isImported = (scope: ReadonlyArray<string>) => (ref: ts.Expression): ref is ts.Identifier =>
    ts.isIdentifier(ref) && locals.has(asBindingName(ref.text)) && !resolveLocal(ref, scope, functions, containers, file);
  const namespaceImports = new Set(imports.filter((item) => item._tag === "NamespaceImport").map((item) => item.local));
  const namespaceMember = (ref: ts.Expression): ref is ts.PropertyAccessExpression =>
    ts.isPropertyAccessExpression(ref) &&
    ts.isIdentifier(ref.expression) &&
    namespaceImports.has(asBindingName(ref.expression.text)) &&
    !shadowsImported(ref.expression.text, ref);
  const isPendingImport = (scope: ReadonlyArray<string>) => (ref: ts.Expression) =>
    isImported(scope)(ref) || namespaceMember(ref);
  const pending = visits.flatMap(({ node, scope }) =>
    referenced(node, modules).filter(isPendingImport(scope)).map((ref) => ({
      from: qualified(scope),
      local: ts.isIdentifier(ref) ? ref.text : ref.expression.getText(file),
      line: lineOf(node),
      construction: ts.isNewExpression(node),
      ...(namespaceMember(ref) ? { member: ref.name.text } : {}),
    })),
  );

  // Calls we cannot account for. Recorded so "no edges" means something.
  const unknown = visits.flatMap(({ node, scope }): Unresolved[] => {
    if ((!ts.isCallExpression(node) && !ts.isNewExpression(node)) || isDeferred(node, modules)) return [];
    const callee = node.expression;
    const known =
      ts.isFunctionExpression(callee) || ts.isArrowFunction(callee) || ts.isParenthesizedExpression(callee) ||
      matchNode(node, file, imported, sources, modules) || matchNode(callee, file, imported, sources, modules) || loadedModule(node) !== undefined && sources(node) !== undefined ||
      resolveLocal(callee, scope, functions, containers, file) || isImported(scope)(callee) || namespaceMember(callee) || isPure(callee, ts.isNewExpression(node)) || isTypedRead(callee) || written(node).length > 0 || effect.has(rootName(callee) ?? "");
    if (known) return [];
    const name = callee.getText(file).replace(/\s+/g, "").slice(0, 40);
    return [unresolved(qualified(scope), name, lineOf(node))];
  });
  return Schema.decodeUnknownSync(FactsSchema)({
    edges: [...direct, ...unknown],
    functions: [...functions].sort(),
    calls,
    pending,
    imports,
    exports: namedExports(file),
  });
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
