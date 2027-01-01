// Parse module declarations into schema-backed semantic import/export variants.
import { Schema } from "effect";
import ts from "typescript";
import { asBindingName, asModuleSpecifier } from "../bindings/bindings.js";
import { asFunctionName } from "../effects/edge.js";

export const ImportSchema = Schema.Union([
  Schema.Struct({ _tag: Schema.Literal("NamedImport"), local: Schema.String, imported: Schema.String, specifier: Schema.String }),
  Schema.Struct({ _tag: Schema.Literal("NamespaceImport"), local: Schema.String, specifier: Schema.String }),
  Schema.Struct({ _tag: Schema.Literal("DefaultImport"), local: Schema.String, specifier: Schema.String }),
]);
export type Import = typeof ImportSchema.Type;

export const ExportSchema = Schema.Union([
  Schema.Struct({ _tag: Schema.Literal("LocalExport"), name: Schema.String, fn: Schema.String }),
  Schema.Struct({ _tag: Schema.Literal("ReExport"), name: Schema.String, imported: Schema.String, specifier: Schema.String }),
  Schema.Struct({ _tag: Schema.Literal("StarExport"), specifier: Schema.String }),
  Schema.Struct({ _tag: Schema.Literal("DefaultExport"), name: Schema.Literal("default"), fn: Schema.String }),
]);
export type Export = typeof ExportSchema.Type;

export const namedImports = (file: ts.SourceFile): Import[] =>
  file.statements.flatMap((statement): Import[] => {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) return [];
    const clause = statement.importClause;
    if (!clause || clause.phaseModifier === ts.SyntaxKind.TypeKeyword) return [];
    const specifier = asModuleSpecifier(statement.moduleSpecifier.text);
    const imports: Import[] = [];
    if (clause.name) imports.push({ _tag: "DefaultImport", local: asBindingName(clause.name.text), specifier });
    const bindings = clause.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) {
      imports.push({ _tag: "NamespaceImport", local: asBindingName(bindings.name.text), specifier });
    } else if (bindings && ts.isNamedImports(bindings)) {
      imports.push(...bindings.elements
        .filter((element) => !element.isTypeOnly)
        .map((element) => ({
          _tag: "NamedImport" as const,
          local: asBindingName(element.name.text),
          imported: asBindingName((element.propertyName ?? element.name).text),
          specifier,
        })));
    }
    return imports;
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
      if (!statement.exportClause) return specifier === undefined ? [] : [{ _tag: "StarExport", specifier }];
      if (!ts.isNamedExports(statement.exportClause)) return [];
      return statement.exportClause.elements.filter((element) => !element.isTypeOnly).flatMap((element): Export[] => {
        const name = asBindingName(element.name.text);
        const local = asBindingName((element.propertyName ?? element.name).text);
        if (specifier !== undefined) return [{ _tag: "ReExport", name, imported: local, specifier }];
        const imported = namedImports(file).find((item) => item.local === local);
        if (imported?._tag === "NamespaceImport") return [];
        if (imported?._tag === "DefaultImport") return [{ _tag: "ReExport", name, imported: "default", specifier: imported.specifier }];
        return imported?._tag === "NamedImport"
          ? [{ _tag: "ReExport", name, imported: imported.imported, specifier: imported.specifier }]
          : [{ _tag: "LocalExport", name, fn: asFunctionName(local) }];
      });
    }
    if (ts.isExportAssignment(statement) && !statement.isExportEquals && ts.isIdentifier(statement.expression)) {
      return [{ _tag: "DefaultExport", name: "default", fn: asFunctionName(statement.expression.text) }];
    }
    const flags = ts.canHaveModifiers(statement) ? (ts.getModifiers(statement) ?? []).map((modifier) => modifier.kind) : [];
    const isDefault = flags.includes(ts.SyntaxKind.DefaultKeyword);
    if (isDefault) {
      if (ts.isFunctionDeclaration(statement) && statement.name) {
        return [{ _tag: "DefaultExport", name: "default", fn: asFunctionName(statement.name.text) }];
      }
      if (ts.isClassDeclaration(statement) && statement.name) {
        return [{ _tag: "DefaultExport", name: "default", fn: asFunctionName(`${statement.name.text}.constructor`) }];
      }
      return [];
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
