// Calls assumed pure. Anything not here, not a rule and not local is "unknown".
import ts from "typescript";

const FUNCTIONS = new Set(["String", "Number", "Boolean", "BigInt", "Symbol", "Array", "Object", "parseInt", "parseFloat", "isNaN", "encodeURIComponent", "decodeURIComponent"]);
const ROOTS = new Set(["Math", "JSON", "Object", "Array", "Number", "String"]);
const CONSTRUCTORS = new Set(["Map", "Set", "WeakMap", "WeakSet", "Error", "TypeError", "RangeError", "URL", "URLSearchParams", "RegExp", "Date", "Array"]);
// Matched on any receiver, so only distinctive array and string methods.
const METHODS = new Set(["map", "filter", "reduce", "flatMap", "forEach", "some", "every", "includes", "indexOf", "join", "split", "slice", "concat", "trim", "replace", "startsWith", "endsWith", "toString", "toUpperCase", "toLowerCase"]);

export const isPure = (callee: ts.Expression, construct: boolean): boolean => {
  if (ts.isIdentifier(callee)) return (construct ? CONSTRUCTORS : FUNCTIONS).has(callee.text);
  if (!ts.isPropertyAccessExpression(callee)) return false;
  return (ts.isIdentifier(callee.expression) && ROOTS.has(callee.expression.text)) || METHODS.has(callee.name.text);
};

// Names imported from "effect". Building an Effect performs nothing, and the
// bodies passed to these combinators are analyzed where they are written.
export const effectImports = (file: ts.SourceFile): ReadonlySet<string> =>
  new Set(
    file.statements.flatMap((s) => {
      if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier)) return [];
      const bindings = s.importClause?.namedBindings;
      if (!/^(?:effect|@effect\/platform(?:-[\w-]+)?)(?:\/|$)/.test(s.moduleSpecifier.text) || !bindings) return [];
      return ts.isNamespaceImport(bindings) ? [bindings.name.text] : bindings.elements.map((e) => e.name.text);
    }),
  );

// The leftmost name of `A.b(c).d`.
export const rootName = (node: ts.Expression): string | undefined => {
  if (ts.isIdentifier(node)) return node.text;
  return ts.isPropertyAccessExpression(node) || ts.isCallExpression(node) ? rootName(node.expression) : undefined;
};
