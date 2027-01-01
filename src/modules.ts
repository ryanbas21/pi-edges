// Parse module declarations into semantic import/export variants.
import ts from "typescript";

export type Import = Readonly<{
  _tag: "NamedImport";
  local: string;
  imported: string;
  specifier: string;
}>;

export type Export =
  | Readonly<{ _tag: "LocalExport"; name: string; fn: string }>
  | Readonly<{ _tag: "ReExport"; name: string; imported: string; specifier: string }>
  | Readonly<{ _tag: "StarExport"; specifier: string }>;

export const namedImports = (file: ts.SourceFile): Import[] =>
  file.statements.flatMap((statement) => {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) return [];
    const clause = statement.importClause;
    if (clause?.phaseModifier === ts.SyntaxKind.TypeKeyword) return [];
    const bindings = clause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) return [];
    const specifier = statement.moduleSpecifier.text;
    return bindings.elements
      .filter((element) => !element.isTypeOnly)
      .map((element) => ({
        _tag: "NamedImport" as const,
        local: element.name.text,
        imported: (element.propertyName ?? element.name).text,
        specifier,
      }));
  });

const isExported = (node: ts.Statement) => {
  const flags = ts.canHaveModifiers(node) ? (ts.getModifiers(node) ?? []).map((modifier) => modifier.kind) : [];
  return flags.includes(ts.SyntaxKind.ExportKeyword) && !flags.includes(ts.SyntaxKind.DefaultKeyword);
};

export const namedExports = (file: ts.SourceFile): Export[] =>
  file.statements.flatMap((statement): Export[] => {
    if (ts.isExportDeclaration(statement)) {
      if (statement.isTypeOnly) return [];
      const specifier = statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)
        ? statement.moduleSpecifier.text
        : undefined;
      if (!statement.exportClause) {
        return specifier === undefined ? [] : [{ _tag: "StarExport", specifier }];
      }
      // Namespace exports are intentionally not callable named exports.
      if (!ts.isNamedExports(statement.exportClause)) return [];
      return statement.exportClause.elements.filter((element) => !element.isTypeOnly).map((element) => {
        const name = element.name.text;
        const local = (element.propertyName ?? element.name).text;
        if (specifier !== undefined) return { _tag: "ReExport", name, imported: local, specifier };
        const imported = namedImports(file).find((item) => item.local === local);
        return imported
          ? { _tag: "ReExport", name, imported: imported.imported, specifier: imported.specifier }
          : { _tag: "LocalExport", name, fn: local };
      });
    }
    if (!isExported(statement)) return [];
    const names = ts.isVariableStatement(statement)
      ? statement.declarationList.declarations.map((declaration) => declaration.name.getText(file))
      : (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name
        ? [statement.name.text]
        : [];
    return names.map((name) => ({
      _tag: "LocalExport",
      name,
      fn: ts.isClassDeclaration(statement) ? `${name}.constructor` : name,
    }));
  });
