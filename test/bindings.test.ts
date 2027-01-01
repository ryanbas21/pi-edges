import { expect, test } from "vitest";
import ts from "typescript";
import { boundValue, loadedModule, resolveBinding, type ModuleSpecifier } from "../src/bindings/bindings.js";

const parse = (source: string) => ts.createSourceFile("fixture.ts", source, ts.ScriptTarget.Latest, true);
const find = (file: ts.SourceFile, predicate: (node: ts.Node) => boolean): ts.Node => {
  let result: ts.Node | undefined;
  const visit = (node: ts.Node) => {
    if (!result && predicate(node)) result = node;
    if (!result) ts.forEachChild(node, visit);
  };
  visit(file);
  if (!result) throw new Error("Expected syntax node was not found");
  return result;
};

test("decodes an identifier binding to its initializer", () => {
  const file = parse('const client = require("node:fs"); client.readFileSync("x");');
  const use = find(file, (node) => ts.isPropertyAccessExpression(node) && node.expression.getText(file) === "client");
  const binding = resolveBinding("client", use);
  expect(binding._tag).toBe("Initializer");
  expect(binding._tag === "Initializer" && binding.expression.getText(file)).toBe('require("node:fs")');
  expect(boundValue("client", use, (expression) => loadedModule(expression))).toBe("node:fs");
});

test("decodes destructured bindings by their local name", () => {
  const file = parse('const { readFileSync: read } = require("fs"); read("x");');
  const use = find(file, (node) => ts.isCallExpression(node) && node.expression.getText(file) === "read");
  expect(resolveBinding("read", use)._tag).toBe("Initializer");
  expect(boundValue("read", use, (expression) => loadedModule(expression))).toBe("fs");
});

test("retains the reason a binding has no initializer", () => {
  const file = parse("function run(client: unknown) { client(); }");
  const use = find(file, (node) => ts.isCallExpression(node) && node.expression.getText(file) === "client");
  expect(resolveBinding("client", use)).toMatchObject({ _tag: "Declared", kind: "parameter" });
  expect(resolveBinding("missing", use)).toEqual({ _tag: "Unbound", name: "missing" });
});

test("decodes imports as declarations rather than unbound names", () => {
  const file = parse('import { readFileSync as read } from "fs"; read("x");');
  const use = find(file, (node) => ts.isCallExpression(node) && node.expression.getText(file) === "read");
  expect(resolveBinding("read", use)).toMatchObject({ _tag: "Declared", kind: "import" });
});

test("resolves var declarations hoisted through nested blocks", () => {
  const file = parse('function run() { { var client = require("fs"); } client.readFileSync("x"); }');
  const use = find(file, (node) => ts.isPropertyAccessExpression(node) && node.expression.getText(file) === "client");
  const binding = resolveBinding("client", use);
  expect(binding._tag).toBe("Initializer");
  expect(binding._tag === "Initializer" && binding.expression.getText(file)).toBe('require("fs")');
});

test("resolves loop bindings within the loop scope", () => {
  const file = parse('for (const client = require("fs"); ready; next()) { client.readFileSync("x"); }');
  const use = find(file, (node) => ts.isPropertyAccessExpression(node) && node.expression.getText(file) === "client");
  expect(resolveBinding("client", use)._tag).toBe("Initializer");
});

test("does not treat a local require parameter as the Node loader", () => {
  const file = parse('function run(require: (name: string) => unknown) { return require("fs"); }');
  const call = find(file, (node) => ts.isCallExpression(node) && node.expression.getText(file) === "require");
  expect(loadedModule(call as ts.Expression)).toBeUndefined();
});

test("accepts dynamic import and preserves the module specifier domain", () => {
  const file = parse('const pending = import("node:crypto");');
  const call = find(file, (node) => ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword);
  const result: ModuleSpecifier | undefined = loadedModule(call as ts.Expression);
  expect(result).toBe("node:crypto");
});

test("does not treat catch bindings as unbound", () => {
  const file = parse("try { run(); } catch (error) { error.message; }");
  const use = find(file, (node) => ts.isPropertyAccessExpression(node) && node.expression.getText(file) === "error");
  expect(resolveBinding("error", use)).toMatchObject({ _tag: "Declared", kind: "catch-parameter" });
});
