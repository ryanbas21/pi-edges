import { expect, test } from "vitest";
import ts from "typescript";
import { namedExports, namedImports } from "../src/modules/modules.js";
import type { BindingName, ModuleSpecifier } from "../src/bindings/bindings.js";

const parse = (source: string) => ts.createSourceFile("fixture.ts", source, ts.ScriptTarget.Latest, true);

test("module imports retain branded local names, imported names and specifiers", () => {
  const file = parse('import { readFileSync as read } from "node:fs";');
  const [entry] = namedImports(file);
  expect(entry).toEqual({
    _tag: "NamedImport",
    local: "read",
    imported: "readFileSync",
    specifier: "node:fs",
  });
  const local: BindingName = entry!.local;
  const imported: BindingName = entry!.imported;
  const specifier: ModuleSpecifier = entry!.specifier;
  expect([local, imported, specifier]).toEqual(["read", "readFileSync", "node:fs"]);
});

test("module exports preserve local, re-export and star-export distinctions", () => {
  const file = parse('import { readFileSync as read } from "node:fs"; export { read as load }; export * from "./other.js";');
  expect(namedExports(file)).toEqual([
    { _tag: "ReExport", name: "load", imported: "readFileSync", specifier: "node:fs" },
    { _tag: "StarExport", specifier: "./other.js" },
  ]);
});

test("re-exports preserve the original module identity", () => {
  const file = parse('export { readFileSync as read } from "node:fs";');
  expect(namedExports(file)).toEqual([
    { _tag: "ReExport", name: "read", imported: "readFileSync", specifier: "node:fs" },
  ]);
});
