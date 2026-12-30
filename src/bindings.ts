// Pure: what a local name holds, when it was bound from something effectful.
import ts from "typescript";
import type { Category } from "./core.js";

/** The category of a value produced by an expression, if it is a known source of effects. */
export type Source = (expression: ts.Expression) => Category | undefined;

/** Strip the wrappers that do not change which value an expression produces. */
const unwrap = (expression: ts.Expression): ts.Expression =>
  ts.isParenthesizedExpression(expression) || ts.isAwaitExpression(expression) ||
    ts.isAsExpression(expression) || ts.isNonNullExpression(expression)
    ? unwrap(expression.expression)
    : expression;

/** Whether a lexical declaration hides Node's require binding at this call site. */
const shadowsRequire = (from: ts.Node): boolean => {
  for (let scope: ts.Node | undefined = from; scope; scope = scope.parent) {
    if (ts.isFunctionLike(scope) && scope.parameters.some((parameter) => names(parameter.name).includes("require")))
      return true;
    if (!ts.isBlock(scope) && !ts.isSourceFile(scope) && !ts.isModuleBlock(scope)) continue;
    for (const statement of scope.statements) {
      if (ts.isVariableStatement(statement) &&
        statement.declarationList.declarations.some((declaration) => names(declaration.name).includes("require")))
        return true;
      if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name?.text === "require")
        return true;
      if (ts.isImportDeclaration(statement)) {
        const clause = statement.importClause;
        const bindings = clause?.namedBindings;
        if (clause?.name?.text === "require" ||
          (bindings && ts.isNamespaceImport(bindings) && bindings.name.text === "require") ||
          (bindings && ts.isNamedImports(bindings) && bindings.elements.some((element) => element.name.text === "require")))
          return true;
      }
    }
  }
  return false;
};

/** The module named by `require("x")` or `import("x")`. */
export const loadedModule = (expression: ts.Expression): string | undefined => {
  const call = unwrap(expression);
  if (!ts.isCallExpression(call)) return undefined;
  const loads = call.expression.kind === ts.SyntaxKind.ImportKeyword ||
    (ts.isIdentifier(call.expression) && call.expression.text === "require" && !shadowsRequire(call));
  const [specifier] = call.arguments;
  return loads && specifier && ts.isStringLiteralLike(specifier) ? specifier.text : undefined;
};

const names = (binding: ts.BindingName): string[] =>
  ts.isIdentifier(binding)
    ? [binding.text]
    : binding.elements.flatMap((element) => ts.isBindingElement(element) ? names(element.name) : []);

// The nearest declaration of `name`: a variable, or "other" for anything that hides one.
const declarationOf = (name: string, from: ts.Node): ts.VariableDeclaration | "other" | undefined => {
  for (let scope: ts.Node | undefined = from; scope; scope = scope.parent) {
    if (ts.isFunctionLike(scope) && scope.parameters.some((p) => names(p.name).includes(name))) return "other";
    if (!ts.isBlock(scope) && !ts.isSourceFile(scope) && !ts.isModuleBlock(scope)) continue;
    for (const statement of scope.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      const found = statement.declarationList.declarations.find((d) => names(d.name).includes(name));
      if (found) return found;
    }
  }
  return undefined;
};

/** The effect category of `name` at `from`, when it was initialized from a source of effects. */
export const boundCategory = (name: string, from: ts.Node, source: Source): Category | undefined => {
  const declaration = declarationOf(name, from);
  return declaration && declaration !== "other" && declaration.initializer
    ? source(declaration.initializer)
    : undefined;
};
