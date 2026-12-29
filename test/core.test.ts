import { expect, test } from "vitest";
import { findEdges, newEdges } from "../src/core.js";

const names = (src: string) => findEdges("a.ts", src).map((e) => `${e.fn}:${e.primitive}`);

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

test("names Effect generators and trusts effect combinators", () => {
  const src = 'import { Effect } from "effect"; const load = Effect.fn("load")(function* () { yield* Effect.sync(() => fetch("/x")); });';
  expect(names(src)).toEqual(["load:fetch"]);
});
