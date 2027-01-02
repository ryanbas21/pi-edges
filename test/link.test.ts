import { posix } from "node:path";
import * as Schema from "effect/Schema";
import { expect, test } from "vitest";
import { analyze } from "../src/core.js";
import { link } from "../src/link.js";
import { toFinding } from "../src/edge.js";
import { PackageExportsSchema } from "../src/project/workspace.js";

const run = (files: Record<string, string>) => {
  const project = new Map(Object.entries(files).map(([p, s]) => [p, analyze(p, s)]));
  const graph = link(project, (from, spec) => posix.join(posix.dirname(from), spec));
  return graph.get("/app.ts")!.map((e) => `${e.fn}:${toFinding(e, "/app.ts").primitive}`);
};
const app = "import { save } from './lib'; export const main = () => save();";
const db = "export const write = () => fetch('/x');";

test.each([
  ["named re-export with rename", "export { write as save } from './db';"],
  ["star re-export", "export * from './db2';"],
  ["import then export", "import { write } from './db'; export { write as save };"],
])("follows a barrel: %s", (_, barrel) => {
  const found = run({
    "/app.ts": app,
    "/lib/index.ts": barrel.replaceAll("'./", "'../"),
    "/db.ts": db,
    "/db2.ts": "export { write as save } from './db';",
  });
  expect(found).toHaveLength(1);
  expect(found[0]).toContain("/db.ts#write()");
});

test("a re-export cycle ends as unknown", () => {
  const found = run({ "/app.ts": app, "/lib.ts": "export * from './other';", "/other.ts": "export * from './lib';" });
  expect(found).toEqual(["main:save()"]);
});

test.each([
  ["exports pointing at dist", { exports: { ".": { types: "./dist/index.d.ts", import: "./dist/index.js" } } }, "@s/db"],
  ["main only", { main: "dist/index.js" }, "@s/db"],
  ["wildcard subpath", { exports: { "./*": "./dist/*.js" } }, "@s/db/index"],
  ["no entry fields", {}, "@s/db"],
])("resolves a workspace package: %s", (_, fields, specifier) => {
  const files = {
    "/packages/app/app.ts": `import { write } from '${specifier}'; export const main = () => write();`,
    "/packages/db/src/index.ts": db,
  };
  const project = new Map(Object.entries(files).map(([p, s]) => [p, analyze(p, s)]));
  const packages = [{ name: "@s/db", manifest: "/packages/db/package.json", ...fields }];
  const graph = link(project, (from, spec) => posix.join(posix.dirname(from), spec), packages);
  expect(graph.get("/packages/app/app.ts")![0]).toMatchObject({ fn: "main", category: "network" });
});

test("resolves an imported class constructor", () => {
  const client = {
    name: "@scope/client",
    manifest: "/node_modules/@scope/client/package.json",
    main: "index.js",
  };
  const root = {
    "/a.ts": "import { Client } from '@scope/client'; export const run = () => new Client();",
    "/node_modules/@scope/client/index.js": "export class Client { constructor() { fetch('/ws'); } }",
  };
  const project = new Map(Object.entries(root).map(([path, text]) => [path, analyze(path, text)] as const));
  const graph = link(project, (from, specifier) => posix.join(posix.dirname(from), specifier), [client]);
  expect(graph.get("/a.ts")?.filter((edge) => edge.fn === "run").map((edge) => [toFinding(edge, "/a.ts").primitive, edge.category]))
    .toEqual([["/node_modules/@scope/client/index.js#Client.constructor()", "network"]]);
});

test("project-local imported functions propagate effects without tainting pure exports", () => {
  const files = {
    "/app.ts": "import { load, add } from './http'; export const viaLoad = () => load(); export const viaAdd = () => add(1, 2);",
    "/http.ts": "export const load = () => fetch('/x'); export const add = (a: number, b: number) => a + b;",
  };
  const project = new Map(Object.entries(files).map(([path, source]) => [path, analyze(path, source)]));
  const graph = link(project, (from, spec) => posix.join(posix.dirname(from), spec));
  const appEdges = graph.get("/app.ts") ?? [];
  expect(appEdges.filter((edge) => edge.fn === "viaLoad").map((edge) => edge.category)).toEqual(["network"]);
  expect(appEdges.some((edge) => edge.fn === "viaAdd")).toBe(false);
});

test("an imported effect module is not also unknown", () => {
  const facts = analyze("/a.ts", "import { readFile } from 'node:fs'; export const f = () => readFile('x');");
  expect(facts.pending).toEqual([]);
});


test("resolves a namespace-imported member call", () => {
  const found = run({
    "/app.ts": "import * as h from './http'; export const viaLoad = () => h.load();",
    "/http.ts": "export const load = () => fetch('/x');",
  });
  expect(found).toHaveLength(1);
  expect(found[0]).toContain("viaLoad:/http.ts#load()");
});

test("resolves namespace members through named and star re-exports", () => {
  const found = run({
    "/app.ts": "import * as h from './barrel'; export const viaLoad = () => h.load();",
    "/barrel.ts": "export * from './named';",
    "/named.ts": "export { load as load } from './http';",
    "/http.ts": "export const load = () => fetch('/x');",
  });
  expect(found).toHaveLength(1);
  expect(found[0]).toContain("viaLoad:/http.ts#load()");
});

test("unresolved namespace members remain unknown", () => {
  const found = run({
    "/app.ts": "import * as h from './http'; export const viaLoad = () => h.missing();",
    "/http.ts": "export const load = () => fetch('/x');",
  });
  expect(found).toEqual(["viaLoad:missing()"]);
});

test("ambiguous namespace members remain unknown", () => {
  const found = run({
    "/app.ts": "import * as h from './barrel'; export const viaLoad = () => h.load();",
    "/barrel.ts": "export * from './one'; export * from './two';",
    "/one.ts": "export const load = () => fetch('/one');",
    "/two.ts": "export const load = () => fetch('/two');",
  });
  expect(found).toEqual(["viaLoad:load()"]);
});

test("resolves a default-imported named default function", () => {
  const files = {
    "/app.ts": "import save from './lib'; export const main = () => save();",
    "/lib.ts": "export default function persist() { fetch('/x'); }",
  };
  const found = run(files);
  expect(found).toHaveLength(1);
  expect(found[0]).toContain("main:/lib.ts#persist()");
});

test("package exports schema accepts conditional targets, arrays and blocked null targets", () => {
  const parsed = Schema.decodeUnknownSync(PackageExportsSchema)({
    ".": { types: "./dist/index.d.ts", import: ["./dist/index.js", null] },
    "./features/*": "./dist/features/*.js",
  });
  expect(parsed).toEqual({
    ".": { types: "./dist/index.d.ts", import: ["./dist/index.js", null] },
    "./features/*": "./dist/features/*.js",
  });
  expect(() => Schema.decodeUnknownSync(PackageExportsSchema)({ ".": 42 })).toThrow();
});
