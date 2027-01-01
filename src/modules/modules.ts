// Parse module declarations into semantic import/export variants.
import ts from "typescript";
import { asBindingName, asModuleSpecifier, type BindingName, type ModuleSpecifier } from "../bindings/bindings.js";
import { asFunctionName, type FunctionName } from "../effects/edge.js";

export type Import = Readonly<{
  _tag: "NamedImport";
  local: BindingName;
  imported: BindingName;
  specifier: ModuleSpecifier;
}>;

export type Export =
  | Readonly<{ _tag: "LocalExport"; name: BindingName; fn: FunctionName }>
  | Readonly<{ _tag: "ReExport"; name: BindingName; imported: BindingName; specifier: ModuleSpecifier }>
  | Readonly<{ _tag: "StarExport"; specifier: ModuleSpecifier }>;

export const namedImports = (file: ts.SourceFile): Import[] =>
  file.statements.flatMap((statement) => {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) return [];
    const clause = statement.importClause;
    if (clause?.phaseModifier === ts.SyntaxKind.TypeKeyword) return [];
    const bindings = clause?.namedBindings;
    if (!bindings) return [];
    const specifier = asModuleSpecifier(statement.moduleSpecifier.text);
    if (ts.isNamespaceImport(bindings)) return [{
      _tag: "NamedImport" as const,
      local: asBindingName(bindings.name.text),
      imported: asBindingName("*"),
      specifier,
    }];
    if (!ts.isNamedImports(bindings)) return [];
    return bindings.elements
      .filter((element) => !element.isTypeOnly)
      .map((element) => ({
        _tag: "NamedImport" as const,
        local: asBindingName(element.name.text),
        imported: asBindingName((element.propertyName ?? element.name).text),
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
        ? asModuleSpecifier(statement.moduleSpecifier.text)
        : undefined;
      if (!statement.exportClause) {
        return specifier === undefined ? [] : [{ _tag: "StarExport", specifier }];
      }
      // Namespace exports are intentionally not callable named exports.
      if (!ts.isNamedExports(statement.exportClause)) return [];
      return statement.exportClause.elements.filter((element) => !element.isTypeOnly).map((element) => {
        const name = asBindingName(element.name.text);
        const local = asBindingName((element.propertyName ?? element.name).text);
        if (specifier !== undefined) return { _tag: "ReExport", name, imported: local, specifier };
        const imported = namedImports(file).find((item) => item.local === local);
        return imported
          ? { _tag: "ReExport", name, imported: imported.imported, specifier: imported.specifier }
          : { _tag: "LocalExport", name, fn: asFunctionName(local) };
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
      name: asBindingName(name),
      fn: asFunctionName(ts.isClassDeclaration(statement) ? `${name}.constructor` : name),
    }));
  });
