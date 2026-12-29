// Pure: the named imports and exports of one file.
import ts from "typescript";

export interface Import { local: string; name: string; specifier: string }
// With a specifier this is a re-export, and `fn` is the name in that module.
// `export * from` is recorded as name "*".
export interface Export { name: string; fn: string; specifier?: string }

export const namedImports = (file: ts.SourceFile): Import[] =>
  file.statements.flatMap((s) => {
    if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier)) return [];
    const specifier = s.moduleSpecifier.text;
    const clause = s.importClause;
    const bindings = clause?.namedBindings;
    if (clause?.phaseModifier === ts.SyntaxKind.TypeKeyword) return [];
    if (!bindings || !ts.isNamedImports(bindings)) return [];
    return bindings.elements
      .filter((e) => !e.isTypeOnly)
      .map((e) => ({ local: e.name.text, name: (e.propertyName ?? e.name).text, specifier }));
  });

const isExported = (node: ts.Statement) => {
  const flags = ts.canHaveModifiers(node) ? (ts.getModifiers(node) ?? []).map((m) => m.kind) : [];
  return flags.includes(ts.SyntaxKind.ExportKeyword) && !flags.includes(ts.SyntaxKind.DefaultKeyword);
};

export const namedExports = (file: ts.SourceFile): Export[] =>
  file.statements.flatMap((s): Export[] => {
    if (ts.isExportDeclaration(s)) {
      if (s.isTypeOnly) return [];
      const from = s.moduleSpecifier && ts.isStringLiteral(s.moduleSpecifier) ? s.moduleSpecifier.text : undefined;
      if (!s.exportClause) return from === undefined ? [] : [{ name: "*", fn: "*", specifier: from }];
      if (!ts.isNamedExports(s.exportClause)) return []; // `export * as ns` is not followed.
      return s.exportClause.elements.filter((e) => !e.isTypeOnly).map((e) => {
        const name = e.name.text;
        const local = (e.propertyName ?? e.name).text;
        if (from !== undefined) return { name, fn: local, specifier: from };
        // `import { a } from "./a"; export { a }` is a re-export too.
        const imported = namedImports(file).find((i) => i.local === local);
        return imported ? { name, fn: imported.name, specifier: imported.specifier } : { name, fn: local };
      });
    }
    if (!isExported(s)) return [];
    const names = ts.isVariableStatement(s)
      ? s.declarationList.declarations.map((d) => d.name.getText(file))
      : (ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) && s.name ? [s.name.text] : [];
    // `new C()` on an imported class runs its constructor.
    return names.map((name) => ({ name, fn: ts.isClassDeclaration(s) ? `${name}.constructor` : name }));
  });
