import { expect, test } from "vitest";
import * as Schema from "effect/Schema";
import ts from "typescript";
import { ExportSchema, ImportSchema, namedExports, namedImports } from "../src/modules.js";

const parse = (source: string) => ts.createSourceFile("fixture.ts", source, ts.ScriptTarget.Latest, true);

test("module imports are parsed into named-import variants", () => {
  const file = parse('import { readFileSync as read } from "node:fs";');
  const [entry] = namedImports(file);
  expect(entry).toEqual({
    _tag: "NamedImport",
    local: "read",
    imported: "readFileSync",
    specifier: "node:fs",
  });
  expect(entry?._tag).toBe("NamedImport");
});

test("namespace imports have their own variant instead of a sentinel imported name", () => {
  const file = parse('import * as fs from "node:fs";');
  expect(namedImports(file)).toEqual([{ _tag: "NamespaceImport", local: "fs", specifier: "node:fs" }]);
});

test("module exports preserve local, re-export and star-export distinctions", () => {
  const file = parse('import { readFileSync as read } from "node:fs"; export { read as load }; export * from "./other.js";');
  expect(namedExports(file)).toEqual([
    { _tag: "ReExport", name: "load", imported: { _tag: "Named", name: "readFileSync" }, specifier: "node:fs" },
    { _tag: "StarExport", specifier: "./other.js" },
  ]);
});

test("re-exports preserve the original module identity", () => {
  const file = parse('export { readFileSync as read } from "node:fs";');
  expect(namedExports(file)).toEqual([
    { _tag: "ReExport", name: "read", imported: { _tag: "Named", name: "readFileSync" }, specifier: "node:fs" },
  ]);
});

test("default and mixed imports retain distinct variants", () => {
  const file = parse('import client, { connect as open } from "./client.js";');
  expect(namedImports(file)).toEqual([
    { _tag: "DefaultImport", local: "client", specifier: "./client.js" },
    { _tag: "NamedImport", local: "open", imported: "connect", specifier: "./client.js" },
  ]);
});

test("named default declarations and identifier assignments are represented as default exports", () => {
  expect(namedExports(parse("export default function save() {}"))).toEqual([
    { _tag: "DefaultExport", name: "default", fn: "save" },
  ]);
  expect(namedExports(parse("const save = () => fetch('/x'); export default save;"))).toEqual([
    { _tag: "DefaultExport", name: "default", fn: "save" },
  ]);
});

test("module facts are decoded by their schemas into branded domain values", () => {
  const [entry] = namedImports(parse('import { readFileSync as read } from "node:fs";'));
  expect(entry).toMatchObject({ _tag: "NamedImport", local: "read", imported: "readFileSync", specifier: "node:fs" });
  expect(() => Schema.decodeUnknownSync(ImportSchema)({
    _tag: "MadeUpImport",
    local: "read",
    specifier: "node:fs",
  })).toThrow();
  expect(() => Schema.decodeUnknownSync(ExportSchema)({
    _tag: "LocalExport",
    name: "save",
    fn: 42,
  })).toThrow();
});

test("default re-exports have an explicit imported-name variant", () => {
  const file = parse('import save from "./save.js"; export { save };');
  expect(namedExports(file)).toEqual([{
    _tag: "ReExport",
    name: "save",
    imported: { _tag: "Default" },
    specifier: "./save.js",
  }]);
});

test("external default re-exports are not represented as named bindings", () => {
  const file = parse('export { default as create } from "./factory.js";');
  expect(namedExports(file)).toEqual([{
    _tag: "ReExport",
    name: "create",
    imported: { _tag: "Default" },
    specifier: "./factory.js",
  }]);
});
