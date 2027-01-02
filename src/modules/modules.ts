// Parse TypeScript module syntax into schema-backed semantic module facts.
import * as Schema from "effect/Schema";
import ts from "typescript";
import { BindingNameSchema, ModuleSpecifierSchema } from "../bindings/bindings.js";
import { FunctionNameSchema } from "../effects/edge.js";

const ImportedNameSchema = Schema.Union([
  Schema.Struct({ _tag: Schema.Literal("Named"), name: BindingNameSchema }),
  Schema.Struct({ _tag: Schema.Literal("Default") }),
]);
export type ImportedName = typeof ImportedNameSchema.Type;

export const ImportSchema = Schema.Union([
  Schema.Struct({
    _tag: Schema.Literal("NamedImport"),
    local: BindingNameSchema,
    imported: BindingNameSchema,
    specifier: ModuleSpecifierSchema,
  }),
  Schema.Struct({
    _tag: Schema.Literal("NamespaceImport"),
    local: BindingNameSchema,
    specifier: ModuleSpecifierSchema,
  }),
  Schema.Struct({
    _tag: Schema.Literal("DefaultImport"),
    local: BindingNameSchema,
    specifier: ModuleSpecifierSchema,
  }),
]);
export type Import = typeof ImportSchema.Type;

export const ExportSchema = Schema.Union([
  Schema.Struct({
    _tag: Schema.Literal("LocalExport"),
    name: BindingNameSchema,
    fn: FunctionNameSchema,
  }),
  Schema.Struct({
    _tag: Schema.Literal("ReExport"),
    name: BindingNameSchema,
    imported: ImportedNameSchema,
    specifier: ModuleSpecifierSchema,
  }),
  Schema.Struct({
    _tag: Schema.Literal("StarExport"),
    specifier: ModuleSpecifierSchema,
  }),
  Schema.Struct({
    _tag: Schema.Literal("DefaultExport"),
    name: Schema.Literal("default"),
    fn: FunctionNameSchema,
  }),
]);
export type Export = typeof ExportSchema.Type;

const decodeImport = Schema.decodeUnknownSync(ImportSchema);
const parseImport = (input: unknown): Import => decodeImport(input);
const decodeExport = Schema.decodeUnknownSync(ExportSchema);
const parseExport = (input: unknown): Export => decodeExport(input);

export const importedNameOf = (name: ImportedName): string => {
  switch (name._tag) {
    case "Named":
      return name.name;
    case "Default":
      return "default";
    default: {
      const exhaustive: never = name;
      return exhaustive;
    }
  }
};

// AST nodes are syntax-level candidates. Only the Schema decoders above create
// semantic Import and Export values consumed by analysis and linking.
export const namedImports = (file: ts.SourceFile): Import[] =>
  file.statements.flatMap((statement) => {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) return [];
    const clause = statement.importClause;
    if (!clause || clause.phaseModifier === ts.SyntaxKind.TypeKeyword) return [];

    const specifier = statement.moduleSpecifier.text;
    const candidates: unknown[] = [];
    if (clause.name) candidates.push({
      _tag: "DefaultImport",
      local: clause.name.text,
      specifier,
    });

    const bindings = clause.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) {
      candidates.push({
        _tag: "NamespaceImport",
        local: bindings.name.text,
        specifier,
      });
    } else if (bindings && ts.isNamedImports(bindings)) {
      candidates.push(...bindings.elements
        .filter((element) => !element.isTypeOnly)
        .map((element) => ({
          _tag: "NamedImport",
          local: element.name.text,
          imported: (element.propertyName ?? element.name).text,
          specifier,
        })));
    }
    return candidates.map((candidate) => parseImport(candidate));
  });

const isExported = (node: ts.Statement) => {
  const flags = ts.canHaveModifiers(node) ? (ts.getModifiers(node) ?? []).map((modifier) => modifier.kind) : [];
  return flags.includes(ts.SyntaxKind.ExportKeyword) && !flags.includes(ts.SyntaxKind.DefaultKeyword);
};

export const namedExports = (file: ts.SourceFile): Export[] => {
  const imports = namedImports(file);
  return file.statements.flatMap((statement): Export[] => {
    if (ts.isExportDeclaration(statement)) {
      if (statement.isTypeOnly) return [];
      const specifier = statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)
        ? statement.moduleSpecifier.text
        : undefined;
      if (!statement.exportClause) {
        return specifier === undefined ? [] : [parseExport({ _tag: "StarExport", specifier })];
      }
      if (!ts.isNamedExports(statement.exportClause)) return [];
      return statement.exportClause.elements
        .filter((element) => !element.isTypeOnly)
        .flatMap((element) => {
          const name = element.name.text;
          const local = (element.propertyName ?? element.name).text;
          if (specifier !== undefined) {
            return [parseExport({
              _tag: "ReExport",
              name,
              imported: local === "default"
                ? { _tag: "Default" }
                : { _tag: "Named", name: local },
              specifier,
            })];
          }
          const imported = imports.find((item) => item.local === local);
          if (imported?._tag === "NamespaceImport") return [];
          if (imported?._tag === "DefaultImport") {
            return [parseExport({
              _tag: "ReExport",
              name,
              imported: { _tag: "Default" },
              specifier: imported.specifier,
            })];
          }
          if (imported?._tag === "NamedImport") {
            return [parseExport({
              _tag: "ReExport",
              name,
              imported: { _tag: "Named", name: imported.imported },
              specifier: imported.specifier,
            })];
          }
          return [parseExport({
            _tag: "LocalExport",
            name,
            fn: local,
          })];
        });
    }

    if (ts.isExportAssignment(statement) && !statement.isExportEquals && ts.isIdentifier(statement.expression)) {
      return [parseExport({
        _tag: "DefaultExport",
        name: "default",
        fn: statement.expression.text,
      })];
    }

    const flags = ts.canHaveModifiers(statement) ? (ts.getModifiers(statement) ?? []).map((modifier) => modifier.kind) : [];
    const isDefault = flags.includes(ts.SyntaxKind.DefaultKeyword);
    if (isDefault) {
      if (ts.isFunctionDeclaration(statement) && statement.name) {
        return [parseExport({
          _tag: "DefaultExport",
          name: "default",
          fn: statement.name.text,
        })];
      }
      if (ts.isClassDeclaration(statement) && statement.name) {
        return [parseExport({
          _tag: "DefaultExport",
          name: "default",
          fn: `${statement.name.text}.constructor`,
        })];
      }
      return [];
    }
    if (!isExported(statement)) return [];

    const names = ts.isVariableStatement(statement)
      ? statement.declarationList.declarations.map((declaration) => declaration.name.getText(file))
      : (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name
        ? [statement.name.text]
        : [];
    return names.map((name) => parseExport({
      _tag: "LocalExport",
      name,
      fn: ts.isClassDeclaration(statement) ? `${name}.constructor` : name,
    }));
  });
};

