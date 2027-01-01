import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { analyze, edgesOf, findEdges, newEdges } from "../src/core.js";
import { toFinding } from "../src/edge.js";

const names = (src: string) => findEdges("a.ts", src).map((e) => `${e.fn}:${toFinding(e, "a.ts").primitive}`);

test("pure code has no edges", () => {
  expect(names("export const add = (a: number, b: number) => a + b;")).toEqual([]);
});

test("attributes effects, including callbacks, to the named function", () => {
  expect(names("function f(xs: number[]) { return xs.map(() => Date.now()); }")).toEqual(["f:Date.now"]);
});

test("tracks imported node modules but not type imports", () => {
  expect(names('import { readFileSync as r } from "node:fs"; const load = () => r("x");')).toEqual(["load:r"]);
  expect(names('import type { Stats } from "fs"; const f = (s: Stats) => s.size;')).toEqual([]);
});

test("propagates concrete categories when an intermediate call is also unresolved", () => {
  const source = "const save = () => fetch('/x'); const run = () => { mystery(); save(); }; const parent = () => run();";
  const found = findEdges("a.ts", source);
  const inherited = found.filter((edge) => edge.fn === "parent");
  expect(inherited.map((edge) => edge.category)).toEqual(["network"]);
});

test("keeps concrete propagation when unresolved calls come from an object binding", () => {
  const source = "const api = { read: () => fetch('/x'), unknown: () => mystery() }; const parent = () => { api.unknown(); api.read(); };";
  expect(findEdges("a.ts", source).filter((edge) => edge.fn === "parent").map((edge) => edge.category)).toEqual(["unknown", "network"]);
});

test("reports a concrete category newly added to an unresolved call", () => {
  const before = findEdges("a.ts", "const run = () => load(); const load = () => mystery();");
  const after = findEdges("a.ts", "const run = () => load(); const load = () => { mystery(); fetch('/x'); };");
  expect(newEdges(before, after).map((edge) => [edge.fn, edge.category])).toEqual([["load", "network"], ["run", "network"]]);
});

test("moving lines is not a regression", () => {
  const a = findEdges("a.ts", "const f = () => fetch('/x');");
  const b = findEdges("a.ts", "\n\nconst f = () => fetch('/x');");
  expect(newEdges(a, b)).toEqual([]);
});

test("same-named methods stay distinct", () => {
  const before = "class Repo { save() { fetch('/r'); } }\nclass Cache { save() {} }";
  const after = "class Repo { save() { fetch('/r'); } }\nclass Cache { save() { fetch('/c'); } }";
  expect(newEdges(findEdges("a.ts", before), findEdges("a.ts", after)).map((e) => e.fn)).toEqual(["Cache.save"]);
});

test("qualifies object methods and nested functions", () => {
  expect(names("const api = { get: () => fetch('/x') }; function a() { function b() { fetch('/y'); } }")).toEqual([
    "api.get:fetch",
    "a.b:fetch",
  ]);
});

test("categorizes each kind of rule", () => {
  const src = 'import { get } from "node:https"; function f() { get("u"); new Date(); console.log(process.env); }';
  expect(findEdges("a.ts", src).map((e) => e.category)).toEqual(["network", "clock", "console", "process"]);
});

test("does not resolve a member call on a shadowing parameter to a local object", () => {
  const found = findEdges("a.ts", "const api = { read: () => fetch('/x') }; const run = (api: { read: () => void }) => api.read();");
  expect(found.filter((edge) => edge.fn === "run").map((edge) => edge.category)).toEqual(["unknown"]);
});

test("does not resolve a shadowed name to an outer effectful function", () => {
  const found = findEdges("a.ts", "const helper = () => fetch('/x'); const run = (helper: () => void) => helper();");
  expect(found.map((edge) => [edge.fn, edge.category])).toEqual([["helper", "network"], ["run", "unknown"]]);
});

test("propagates effects up through local calls, including cycles", () => {
  const src = "const a = () => b(); function b() { c(); a(); } function c() { fetch('/x'); }";
  expect(names(src).sort()).toEqual(["a:b()", "b:c()", "c:fetch"]);
});

test("resolves this, objects, constructors and callbacks", () => {
  const src = `
    const log = (x: number) => console.log(x);
    class R { constructor() { fetch('/x'); } load() { this.save(); } save() { log(1); } }
    const api = { get: () => Date.now() };
    const make = () => new R();
    const each = (xs: number[]) => xs.forEach(log);
    const read = () => api.get();`;
  const found = names(src);
  for (const e of ["R.save:log()", "R.load:R.save()", "make:R.constructor()", "each:log()", "read:api.get()"])
    expect(found).toContain(e);
});

test("a bare call does not resolve to a class member", () => {
  expect(names("class R { save() { fetch('/x'); } run() { save(); } }")).toEqual(["R.save:fetch", "R.run:save()"]);
});

test("marks unresolved calls unknown and propagates it", () => {
  const src = "import { q } from './db'; const load = () => q(); const run = () => load(); const ok = (xs: string[]) => xs.map((x) => x.trim());";
  expect(names(src)).toEqual(["load:q()", "run:load()"]);
});

test("names Effect generators, and deferred work is not an edge", () => {
  const src = 'import { Effect } from "effect"; const load = Effect.fn("load")(function* () { yield* Effect.sync(() => fetch("/x")); Effect.runSync(program); });';
  expect(names(src)).toEqual(["load:Effect.runSync"]);
});

test("does not classify block-scoped shadowed names outside their block", () => {
  const source = "const run = () => { { const fetch = () => 1; fetch(); } fetch('/x'); };";
  expect(findEdges("a.ts", source).map((edge) => edge.category)).toEqual(["network"]);
});

test("does not classify shadowed ambient names as platform effects", () => {
  expect(names("function fetch() { console.log('local'); } const run = () => fetch();")).toEqual([
    "fetch:console.log",
    "run:fetch()",
  ]);
  expect(names("const run = (fetch: () => number) => fetch();")).toEqual(["run:fetch()"]);
});

test("recognizes globalThis and window platform APIs", () => {
  const found = findEdges("a.ts", "const a = () => globalThis.fetch('/x'); const b = () => window.localStorage.getItem('x');");
  expect(found.map((edge) => edge.category)).toEqual(["network", "storage"]);
});

test("recognizes aliased namespace imports", () => {
  const found = findEdges("a.ts", 'import * as nodeFs from "node:fs"; const load = () => nodeFs.readFileSync("x");');
  expect(found.map((edge) => edge.category)).toEqual(["fs"]);
});

test("classifies timer and crypto modules through import aliases", () => {
  const src = 'import { randomUUID as id } from "node:crypto"; import { setTimeout as sleep } from "node:timers/promises"; const run = () => { id(); sleep(1); };';
  expect(findEdges("a.ts", src).map((edge) => edge.category)).toEqual(["random", "timer"]);
});

test("recognizes browser globals and network constructors", () => {
  const src = "const run = () => { navigator.userAgent; location.href; new WebSocket('wss://example.test'); };";
  expect(findEdges("a.ts", src).map((edge) => edge.category)).toEqual(["dom", "dom", "network"]);
});

test("does not treat a shadowed window object as the browser global", () => {
  const found = findEdges("a.ts", "const run = (window: { fetch: () => void }) => window.fetch();");
  expect(found.map((edge) => edge.category)).toEqual(["unknown"]);
});

test("classifies custom module imports with aliases from the project registry", () => {
  const source = 'import { PrismaClient as Client, createClient as makeClient, unrelated } from "@acme/db"; const run = () => { new Client(); makeClient(); unrelated(); };';
  const registry = [{ module: "@acme/db", imports: ["PrismaClient", "createClient"], category: "storage" as const }];
  const found = edgesOf("a.ts", analyze("a.ts", source, registry));
  expect(found.map((edge) => edge.category)).toEqual(["storage", "storage", "unknown"]);
});

test("labels direct, propagated and unresolved effects by confidence", () => {
  const found = findEdges("a.ts", "const run = () => load(); const load = () => fetch('/x'); const unknown = () => mystery();");
  expect(found.find((edge) => edge.fn === "load")?.confidence).toBe("high");
  expect(found.find((edge) => edge.fn === "run")?.confidence).toBe("medium");
  expect(found.find((edge) => edge.fn === "unknown")?.confidence).toBe("low");
});

test("recognizes common HTTP and database client packages", () => {
  const source = 'import axios from "axios"; import { PrismaClient } from "@prisma/client"; const run = () => { axios.get("/users"); new PrismaClient(); };';
  expect(findEdges("a.ts", source).map((edge) => edge.category)).toEqual(["network", "storage"]);
});

test("recognizes AWS SDK client package subpaths", () => {
  const source = 'import { S3Client } from "@aws-sdk/client-s3"; const run = () => new S3Client({});';
  expect(findEdges("a.ts", source).map((edge) => edge.category)).toEqual(["network"]);
});

const concrete = (source: string) =>
  findEdges("a.ts", source).filter((e) => e.category !== "unknown").map((e) => [toFinding(e, "a.ts").primitive, e.category]);

test.each([
  ["a dynamic import", "async () => { const fs = await import('node:fs/promises'); await fs.rm('x') }", "fs.rm", "fs"],
  ["a destructured dynamic import", "async () => { const { rm } = await import('node:fs/promises'); await rm('x') }", "rm", "fs"],
  ["require", "() => { const cp = require('child_process'); cp.execSync('ls') }", "cp.execSync", "process"],
  ["destructured require", "() => { const { execSync } = require('child_process'); execSync('ls') }", "execSync", "process"],
  ["an inline require", "() => require('fs').readFileSync('x')", "require('fs').readFileSync", "fs"],
  ["a constructed require", "() => { const { Pool } = require('pg'); return new Pool() }", "new Pool()", "storage"],
  ["stdout", "() => process.stdout.write('x')", "process.stdout.write", "console"],
  ["the working directory", "() => process.cwd()", "process.cwd", "process"],
])("sees effects through %s", (_, body, primitive, category) => {
  expect(concrete(`export const f = ${body}`)).toContainEqual([primitive, category]);
});

test("does not treat a shadowed require as the Node module loader", () => {
  expect(concrete("export const f = (require: (name: string) => unknown) => require('fs')")).toEqual([]);
  expect(concrete("export const f = () => { const require = (name: string) => name; return require('fs') }")).toEqual([]);
  expect(concrete("function require(name: string) { return name } export const f = () => require('fs')")).toEqual([]);
});

test("a parameter or unrelated module does not pick up a loaded module's effects", () => {
  expect(concrete("const cp = require('child_process'); export const f = (cp: any) => cp.execSync('ls')")).toEqual([]);
  expect(concrete("export const f = () => { const x = require('./pure.js'); x.run() }")).toEqual([]);
});

const effectful = (body: string) =>
  concrete(`import { Array, Clock, Console, Effect, FileSystem, ManagedRuntime, Stream } from 'effect'; ${body}`);

test.each([
  ["Effect.runPromise", "export const f = () => Effect.runPromise(program)", "Effect.runPromise"],
  ["Effect.runFork in a pipe", "export const f = () => program.pipe(Effect.runFork)", "Effect.runFork"],
  ["a ManagedRuntime", "const runtime = ManagedRuntime.make(layer); export const f = () => runtime.runPromiseExit(program)", "runtime.runPromiseExit"],
])("reports %s as a run edge", (_, body, primitive) => {
  expect(effectful(body)).toContainEqual([primitive, "run"]);
});

test("recognizes namespace imports, named run imports and runMain", () => {
  expect(concrete("import * as E from 'effect/Effect'; export const f = () => E.runSync(p)")).toEqual([["E.runSync", "run"]]);
  expect(concrete("import { runPromise } from 'effect/Effect'; export const f = () => runPromise(p)")).toEqual([["runPromise", "run"]]);
  expect(concrete("import { NodeRuntime } from '@effect/platform-node'; NodeRuntime.runMain(p)")).toEqual([["NodeRuntime.runMain", "run"]]);
});

test.each([
  ["Effect's own services", "export const f = Effect.gen(function*() { yield* Console.log('x'); yield* Clock.currentTimeMillis; const fs = yield* FileSystem.FileSystem; yield* fs.exists('a') })"],
  ["raw calls in a generator", "export const f = Effect.gen(function*() { console.log('x') })"],
  ["object callbacks", "export const f = () => Effect.tryPromise({ try: () => fetch('/x'), catch: (e) => e })"],
  ["stream callbacks", "export const f = () => Stream.map(s, () => Date.now())"],
  ["a function passed to a combinator", "const log = () => console.log('x'); export const f = () => Effect.sync(log)"],
  ["forking inside a program", "export const f = Effect.gen(function*() { yield* Effect.forkChild(p) })"],
])("does not report deferred work: %s", (_, body) => {
  const found = findEdges("a.ts", `import { Clock, Console, Effect, FileSystem, Stream } from 'effect'; ${body}`);
  expect(found.filter((e) => e.fn === "f")).toEqual([]);
});

test("raw effects evaluated eagerly are still edges", () => {
  expect(effectful("export const f = () => Effect.succeed(Date.now())")).toEqual([["Date.now", "clock"]]);
  expect(effectful("export const f = (xs: string[]) => Array.map(xs, (x) => console.log(x))")).toEqual([["console.log", "console"]]);
});

test.each([
  ["an ambient function passed as a value", "export const f = (xs: string[]) => xs.map(fetch)", "fetch", "network"],
  ["destructuring", "export const f = () => { const { env } = process; return env.X }", "process.env", "process"],
  ["element access", "export const f = () => process['env'].X", "process.env", "process"],
])("is not silently clean through %s", (_, source, primitive, category) => {
  expect(concrete(source)).toEqual([[primitive, category]]);
});

test("shadowed names are not picked up by the new forms", () => {
  expect(concrete("export const f = (fetch: any, xs: string[]) => xs.map(fetch)")).toEqual([]);
  expect(concrete("export const f = (process: any) => { const { env } = process; return process['env'] }")).toEqual([]);
});

// The analyzer has to see its own shell.
test.each(["index.ts", "cli-main.ts"])("finds where its own %s runs Effects", (name) => {
  const source = readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");
  expect(findEdges(name, source).map((e) => e.category)).toContain("run");
});


test("Effect namespace configuration and unknown members stay pure", () => {
  const source = "import { Console, Random } from \"effect\"; export const f = () => { Console.layer; Console.withConsole; Console.someFutureMember; Random.layer; Random.withSeed; Random.someFutureMember; }";
  expect(concrete(source)).toEqual([]);
});

test.each([
  ["a parameter shadows a platform API throughout its function", "export const run = (fetch: () => unknown) => fetch()", []],
  ["a nested function parameter does not shadow the outer platform API", "export const run = () => { const nested = (fetch: () => unknown) => fetch(); return fetch('/x'); }", [["fetch","network"]]],
  ["a nested block binding does not shadow an outer platform API", "export const run = () => { { const fetch = () => 1; fetch(); } return fetch('/x'); }", [["fetch","network"]]],
  ["a block binding shadows the platform API inside its block", "export const run = () => { { const fetch = () => 1; fetch(); } }", []],
  ["a var binding is visible outside its nested block", "export const run = () => { { var fetch = () => 1; } fetch(); }", []],
  ["a top-level var binding is visible outside its nested block", "{ var fetch = () => 1; } export const run = () => fetch();", []],
  ["a loop binding shadows only within the loop", "export const run = () => { for (const fetch of []) fetch(); return fetch('/x'); }", [["fetch","network"]]],
  ["a catch binding shadows only within the catch clause", "export const run = () => { try {} catch (fetch) { fetch(); } return fetch('/x'); }", [["fetch","network"]]],
] as const)("preserves lexical scope behavior: %s", (_, source, expected) => {
  expect(concrete(source)).toEqual(expected);
});

test("a nested function's parameter does not shadow a same-named outer binding", () => {
  const source = "const helper = () => fetch('/outer'); export const run = () => { const nested = (helper: () => void) => helper(); return helper(); };";
  expect(findEdges("a.ts", source).filter((edge) => edge.category === "network").map((edge) => [edge.fn, edge.category])).toEqual([
    ["helper", "network"],
    ["run", "network"],
  ]);
});
