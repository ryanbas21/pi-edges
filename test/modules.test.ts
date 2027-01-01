import { expect, test } from "vitest";
import ts from "typescript";
import { namedExports, namedImports } from "../src/modules.js";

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
