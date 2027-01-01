// Bindings are decoded from TypeScript syntax here. Consumers work with
// semantic names and resolved initializers, not sentinel strings or AST guesses.
import ts from "typescript";
import type { EffectCategory } from "./edge.js";

export type BindingName = string & { readonly __brand: "BindingName" };
export type ModuleSpecifier = string & { readonly __brand: "ModuleSpecifier" };

const bindingName = (value: string): BindingName => value as BindingName;
const moduleSpecifier = (value: string): ModuleSpecifier => value as ModuleSpecifier;

/** What an expression produces, if it is a known kind of value. */
export type Source<A = EffectCategory> = (expression: ts.Expression) => A | undefined;

/** A lexical binding after resolving the nearest declaration at a use site. */
export type BindingResolution =
  | { readonly _tag: "Initializer"; readonly name: BindingName; readonly declaration: ts.VariableDeclaration; readonly expression: ts.Expression }
  | { readonly _tag: "Shadowed"; readonly name: BindingName }
  | { readonly _tag: "Unbound"; readonly name: BindingName };

/** Strip wrappers that preserve the value produced by an expression. */
const unwrap = (expression: ts.Expression): ts.Expression => {
  if (
    ts.isParenthesizedExpression(expression) ||
    ts.isAwaitExpression(expression) ||
    ts.isAsExpression(expression) ||
    ts.isNonNullExpression(expression)
  ) return unwrap(expression.expression);
  return expression;
};

const names = (binding: ts.BindingName): ReadonlyArray<BindingName> =>
  ts.isIdentifier(binding)
    ? [bindingName(binding.text)]
    : binding.elements.flatMap((element) =>
        ts.isBindingElement(element) ? names(element.name) : [],
      );

const declaresName = (statement: ts.Statement, name: BindingName): boolean => {
  if (ts.isVariableStatement(statement))
    return statement.declarationList.declarations.some((declaration) => names(declaration.name).includes(name));
  if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement))
    return statement.name?.text === name;
  if (ts.isImportDeclaration(statement)) {
    const clause = statement.importClause;
    const bindings = clause?.namedBindings;
    return clause?.name?.text === name ||
      !!bindings && ts.isNamespaceImport(bindings) && bindings.name.text === name ||
      !!bindings && ts.isNamedImports(bindings) && bindings.elements.some((element) => element.name.text === name);
  }
  return false;
};

/** Whether a lexical declaration hides Node's require binding at this call site. */
const shadowsRequire = (from: ts.Node): boolean => {
  const requireName = bindingName("require");
  for (let scope: ts.Node | undefined = from; scope; scope = scope.parent) {
    if (ts.isFunctionLike(scope) && scope.parameters.some((parameter) => names(parameter.name).includes(requireName)))
      return true;
    if (!ts.isBlock(scope) && !ts.isSourceFile(scope) && !ts.isModuleBlock(scope)) continue;
    if (scope.statements.some((statement) => declaresName(statement, requireName))) return true;
  }
  return false;
};

/** Decode the module specifier from require("x") or import("x"). */
export const loadedModule = (expression: ts.Expression): ModuleSpecifier | undefined => {
  const call = unwrap(expression);
  if (!ts.isCallExpression(call)) return undefined;
  const loads = call.expression.kind === ts.SyntaxKind.ImportKeyword ||
    ts.isIdentifier(call.expression) && call.expression.text === "require" && !shadowsRequire(call);
  const [specifier] = call.arguments;
  return loads && specifier && ts.isStringLiteralLike(specifier)
    ? moduleSpecifier(specifier.text)
    : undefined;
};

/**
 * Resolve the nearest lexical declaration. A declaration without an
 * initializer, or a non-variable declaration, is explicitly Shadowed rather
 * than being confused with an absent name.
 */
export const resolveBinding = (name: string, from: ts.Node): BindingResolution => {
  const semanticName = bindingName(name);
  for (let scope: ts.Node | undefined = from; scope; scope = scope.parent) {
    if (ts.isFunctionLike(scope) && scope.parameters.some((parameter) => names(parameter.name).includes(semanticName)))
      return { _tag: "Shadowed", name: semanticName };

    if (!ts.isBlock(scope) && !ts.isSourceFile(scope) && !ts.isModuleBlock(scope)) continue;

    for (const statement of scope.statements) {
      if (ts.isVariableStatement(statement)) {
        const declaration = statement.declarationList.declarations.find((item) => names(item.name).includes(semanticName));
        if (declaration) {
          return declaration.initializer
            ? { _tag: "Initializer", name: semanticName, declaration, expression: declaration.initializer }
            : { _tag: "Shadowed", name: semanticName };
        }
      } else if (declaresName(statement, semanticName)) {
        return { _tag: "Shadowed", name: semanticName };
      }
    }
  }
  return { _tag: "Unbound", name: semanticName };
};

/** What name holds at a use site, according to its decoded initializer. */
export const boundValue = <A = EffectCategory>(
  name: string,
  from: ts.Node,
  source: Source<A>,
): A | undefined => {
  const binding = resolveBinding(name, from);
  return binding._tag === "Initializer" ? source(binding.expression) : undefined;
};
