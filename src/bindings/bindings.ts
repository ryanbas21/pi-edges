import ts from "typescript";
import * as Schema from "effect/Schema";
import type { EffectCategory } from "../effects/edge.js";

const NonEmptyIdentity = Schema.String.check(Schema.isNonEmpty());

export const BindingNameSchema = NonEmptyIdentity.pipe(Schema.brand("BindingName"));
export type BindingName = typeof BindingNameSchema.Type;

export const ModuleSpecifierSchema = NonEmptyIdentity.pipe(Schema.brand("ModuleSpecifier"));
export type ModuleSpecifier = typeof ModuleSpecifierSchema.Type;

const decodeBindingName = Schema.decodeUnknownSync(BindingNameSchema);
const decodeModuleSpecifier = Schema.decodeUnknownSync(ModuleSpecifierSchema);

/** Brand a binding name already extracted from trusted TypeScript syntax. */
export const asBindingName = (value: string): BindingName => decodeBindingName(value);
/** Brand a module specifier already extracted from trusted TypeScript syntax. */
export const asModuleSpecifier = (value: string): ModuleSpecifier => decodeModuleSpecifier(value);

export type Source<A = EffectCategory> = (expression: ts.Expression) => A | undefined;

export type BindingDeclarationKind =
  | "parameter" | "catch-parameter" | "uninitialized-variable" | "import"
  | "function" | "class" | "enum" | "loop-binding";

export type BindingResolution =
  | { readonly _tag: "Initializer"; readonly name: BindingName; readonly declaration: ts.VariableDeclaration; readonly expression: ts.Expression }
  | { readonly _tag: "Declared"; readonly name: BindingName; readonly kind: BindingDeclarationKind; readonly declaration: ts.Node }
  | { readonly _tag: "Unbound"; readonly name: BindingName };

const unwrap = (expression: ts.Expression): ts.Expression => {
  if (
    ts.isParenthesizedExpression(expression) || ts.isAwaitExpression(expression) ||
    ts.isAsExpression(expression) || ts.isNonNullExpression(expression)
  ) return unwrap(expression.expression);
  return expression;
};

const names = (binding: ts.BindingName): ReadonlyArray<BindingName> =>
  ts.isIdentifier(binding)
    ? [asBindingName(binding.text)]
    : binding.elements.flatMap((element) =>
        ts.isBindingElement(element) ? names(element.name) : [],
      );

const hasName = (binding: ts.BindingName, name: BindingName): boolean => names(binding).includes(name);
const declared = (name: BindingName, kind: BindingDeclarationKind, declaration: ts.Node): BindingResolution =>
  ({ _tag: "Declared", name, kind, declaration });

const importDeclares = (statement: ts.ImportDeclaration, name: BindingName): boolean => {
  const clause = statement.importClause;
  const bindings = clause?.namedBindings;
  return clause?.name?.text === name ||
    !!bindings && ts.isNamespaceImport(bindings) && bindings.name.text === name ||
    !!bindings && ts.isNamedImports(bindings) && bindings.elements.some((element) => element.name.text === name);
};

const directDeclaration = (statement: ts.Statement, name: BindingName): BindingResolution | undefined => {
  if (ts.isVariableStatement(statement)) {
    const declaration = statement.declarationList.declarations.find((item) => hasName(item.name, name));
    if (!declaration) return undefined;
    return declaration.initializer
      ? { _tag: "Initializer", name, declaration, expression: declaration.initializer }
      : declared(name, "uninitialized-variable", declaration);
  }
  if (ts.isFunctionDeclaration(statement) && statement.name?.text === name) return declared(name, "function", statement);
  if (ts.isClassDeclaration(statement) && statement.name?.text === name) return declared(name, "class", statement);
  if (ts.isEnumDeclaration(statement) && statement.name.text === name) return declared(name, "enum", statement);
  if (ts.isImportDeclaration(statement) && importDeclares(statement, name)) return declared(name, "import", statement);
  return undefined;
};

// Find var declarations hoisted through nested blocks, but not functions.
const hoistedVar = (scope: ts.Node, name: BindingName): ts.VariableDeclaration | undefined => {
  let found: ts.VariableDeclaration | undefined;
  const visit = (node: ts.Node) => {
    if (found) return;
    if (node !== scope && (ts.isFunctionLike(node) || ts.isClassLike(node))) return;
    if (ts.isVariableDeclaration(node) && ts.isVariableDeclarationList(node.parent) &&
      (node.parent.flags & ts.NodeFlags.BlockScoped) === 0 && hasName(node.name, name)) {
      found = node;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(scope);
  return found;
};

const loopDeclaration = (
  node: ts.ForStatement | ts.ForInStatement | ts.ForOfStatement,
  name: BindingName,
): ts.VariableDeclaration | undefined => {
  const initializer = node.initializer;
  return initializer && ts.isVariableDeclarationList(initializer)
    ? initializer.declarations.find((declaration) => hasName(declaration.name, name))
    : undefined;
};

export const resolveBinding = (name: string, from: ts.Node): BindingResolution => {
  const semanticName = asBindingName(name);
  for (let scope: ts.Node | undefined = from; scope; scope = scope.parent) {
    if (ts.isParameter(scope) && hasName(scope.name, semanticName))
      return declared(semanticName, "parameter", scope);
    if (ts.isFunctionLike(scope)) {
      const parameter = scope.parameters.find((item) => hasName(item.name, semanticName));
      if (parameter) return declared(semanticName, "parameter", parameter);
    }
    if (ts.isCatchClause(scope) && scope.variableDeclaration && hasName(scope.variableDeclaration.name, semanticName))
      return declared(semanticName, "catch-parameter", scope.variableDeclaration);
    if ((ts.isFunctionExpression(scope) || ts.isClassExpression(scope)) && scope.name?.text === semanticName)
      return declared(semanticName, ts.isFunctionExpression(scope) ? "function" : "class", scope);

    if (ts.isForStatement(scope) || ts.isForInStatement(scope) || ts.isForOfStatement(scope)) {
      const declaration = loopDeclaration(scope, semanticName);
      if (declaration) {
        return declaration.initializer
          ? { _tag: "Initializer", name: semanticName, declaration, expression: declaration.initializer }
          : declared(semanticName, "loop-binding", declaration);
      }
    }

    if (ts.isBlock(scope) || ts.isModuleBlock(scope) || ts.isSourceFile(scope) || ts.isCaseBlock(scope)) {
      const statements = ts.isCaseBlock(scope)
        ? scope.clauses.flatMap((clause) => clause.statements)
        : scope.statements;
      for (const statement of statements) {
        const result = directDeclaration(statement, semanticName);
        if (result) return result;
      }
    }

    const varScope = ts.isFunctionLike(scope) && "body" in scope
      ? scope.body
      : ts.isSourceFile(scope) || ts.isModuleBlock(scope) ? scope : undefined;
    if (varScope) {
      const declaration = hoistedVar(varScope, semanticName);
      if (declaration) {
        return declaration.initializer
          ? { _tag: "Initializer", name: semanticName, declaration, expression: declaration.initializer }
          : declared(semanticName, "uninitialized-variable", declaration);
      }
    }
  }
  return { _tag: "Unbound", name: semanticName };
};

const shadowsRequire = (from: ts.Node): boolean => resolveBinding("require", from)._tag !== "Unbound";

export const loadedModule = (expression: ts.Expression): ModuleSpecifier | undefined => {
  const call = unwrap(expression);
  if (!ts.isCallExpression(call)) return undefined;
  const dynamicImport = call.expression.kind === ts.SyntaxKind.ImportKeyword;
  const commonJsRequire = ts.isIdentifier(call.expression) &&
    call.expression.text === "require" && !shadowsRequire(call);
  const [specifier] = call.arguments;
  return (dynamicImport || commonJsRequire) && specifier && ts.isStringLiteralLike(specifier)
    ? asModuleSpecifier(specifier.text)
    : undefined;
};

export const boundValue = <A = EffectCategory>(
  name: string,
  from: ts.Node,
  source: Source<A>,
): A | undefined => {
  // Some callers have no syntactic root (for example, a call on a call result).
  // Empty text is not a binding identity and must not enter the branded parser.
  if (name.length === 0) return undefined;
  const binding = resolveBinding(name, from);
  return binding._tag === "Initializer" ? source(binding.expression) : undefined;
};
