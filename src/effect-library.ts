// Pure: what counts as a side effect when a file uses the Effect library.
import ts from "typescript";
import type { Category } from "./core.js";

/** Local name -> Effect module it refers to, e.g. `FS` -> `FileSystem`. */
export type EffectModules = ReadonlyMap<string, string>;

const FROM_EFFECT = /^(?:effect|@effect\/platform)(?:\/|$)/;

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

const only = (category: Category, ...members: string[]) => (member: string) =>
  members.includes(member) ? category : undefined;
const only = (category: Category, ...members: string[]) => (member: string) =>
  members.includes(member) ? category : undefined;

// Members that perform an effect when the resulting Effect runs.
const MEMBERS: Record<string, (member: string) => Category | undefined> = {
  // Keep this list intentional: namespace configuration and layer members are pure.
  Console: only("console", "log", "logTrace", "logDebug", "logInfo", "logWarning", "logError", "logFatal", "logWithLevel"),
  Random: only("random", "next", "nextBoolean", "nextInt", "nextRange", "nextIntBetween", "shuffle"),
  Clock: only("clock", "currentTimeMillis", "currentTimeNanos", "clockWith"),
  DateTime: only("clock", "now", "nowAsDate"),
  HttpClient: only("network", "get", "post", "put", "patch", "del", "head", "options", "execute"),
  Effect: (member) =>
    member === "sleep" ? "timer" : /^log(?:Trace|Debug|Info|Warning|Error|Fatal|WithLevel)?$/.test(member) ? "console" : undefined,
};

// Services that stand for a capability. Asking for one is what makes a function effectful.
const SERVICES: Record<string, Category> = {
  FileSystem: "fs",
  ChildProcessSpawner: "process",
  Stdio: "process",
  Terminal: "console",
  HttpClient: "network",
  KeyValueStore: "storage",
};

/** `Module.member` as [module, member], when `Module` came from Effect. */
const moduleMember = (expression: ts.Expression, modules: EffectModules): readonly [string, string] | undefined => {
  if (!ts.isPropertyAccessExpression(expression) || !ts.isIdentifier(expression.expression)) return undefined;
  const module = modules.get(expression.expression.text);
  return module === undefined ? undefined : [module, expression.name.text];
};

/** The effect of referring to `Module.member`: an effectful operation or a service tag. */
export const effectMember = (expression: ts.Expression, modules: EffectModules): Category | undefined => {
  const found = moduleMember(expression, modules);
  if (!found) return undefined;
  const [module, member] = found;
  const operation = MEMBERS[module]?.(member);
  if (operation) return operation;

  // A service tag is effectful when used as the receiver of `.pipe(...)`.
  // Keep the reported primitive at the tag itself, not the whole pipeline.
  const parent = expression.parent;
  if (SERVICES[module] && ts.isPropertyAccessExpression(parent) &&
    parent.expression === expression && parent.name.text === "pipe" &&
    ts.isCallExpression(parent.parent) && parent.parent.expression === parent) {
    return SERVICES[module];
  }
  return undefined;
};

/** The service tag acquired by `yield* Module.Module`. */
const acquired = (expression: ts.Expression, modules: EffectModules): string | undefined => {
  if (!ts.isYieldExpression(expression) || !expression.asteriskToken || !expression.expression) return undefined;
  const target = expression.expression;
  const direct = moduleMember(target, modules);
  if (direct && direct[0] === direct[1]) return direct[0];
  // Service tags are often piped into an Effect before being yielded.
  if (ts.isCallExpression(target) && ts.isPropertyAccessExpression(target.expression) &&
    target.expression.name.text === "pipe") {
    const piped = moduleMember(target.expression.expression, modules);
    if (piped && piped[0] === piped[1]) return piped[0];
  }
  return undefined;
};

export const serviceCategory = (expression: ts.Expression, modules: EffectModules): Category | undefined =>
  SERVICES[acquired(expression, modules) ?? ""];

/** `Path` is a service too, but everything on it is pure. */
export const isPathService = (expression: ts.Expression, modules: EffectModules): true | undefined =>
  acquired(expression, modules) === "Path" || undefined;
