import { expect, test } from "vitest";
import { findEdges } from "../src/core.js";

const categories = (source: string) => findEdges("a.ts", source).map((e) => e.category);

test.each([
  ["module state", "let n = 0; export const f = () => { n++ }"],
  ["closure state", "export const make = () => { let n = 0; return () => n++ }"],
  ["a parameter's property", "export const f = (u: any) => { u.name = 'x' }"],
  ["a parameter's array", "export const f = (xs: number[]) => xs.sort()"],
  ["an aliased parameter's array", "export const f = (xs: number[]) => { const alias = xs; alias.push(1) }"],
  ["an aliased parameter's map", "export const f = (values: Map<string, number>) => { const alias = values; alias.set('x', 1) }"],
  ["a module map", "const seen = new Map(); export const f = (k: string) => seen.set(k, 1)"],
  ["this", "export class C { n = 0; f() { this.n += 1 } }"],
  ["Object.assign", "export const f = (u: object) => Object.assign(u, { a: 1 })"],
  ["delete", "export const f = (u: any) => { delete u.a }"],
  ["destructuring", "let a = 0; export const f = (p: number[]) => { [a] = p }"],
  ["a sorted parameter inside an expression", "export const f = (xs: number[]) => Math.max(...xs.sort())"],
  ["a handler", "let hits = 0; app.get('/', () => { hits++ })"],
])("reports writes to %s", (_, source) => {
  expect(categories(source)).toContain("mutation");
});

test.each([
  ["locals", "export const f = () => { let n = 0; n++; const o: any = {}; o.a = n; return o }"],
  ["a local array in a callback", "export const f = (xs: number[]) => { const out: number[] = []; xs.forEach((x) => out.push(x)); return out }"],
  ["a reduce accumulator", "export const f = (xs: string[]) => xs.reduce((acc: any, x) => { acc[x] = 1; return acc }, {})"],
  ["a reassigned parameter", "export const f = (n: number) => { n += 1; return n }"],
  ["a constructor", "export class C { n: number; constructor() { this.n = 1 } }"],
  ["sorting a copy", "export const f = (xs: number[]) => [...xs].sort()"],
  ["typed reads", "export const f = (xs: number[], d: Date, p: Promise<number>) => { xs.find(Boolean); d.getTime(); p.then((x) => x) }"],
])("stays clean for %s", (_, source) => {
  expect(categories(source)).toEqual([]);
});

test("an untyped receiver is still unknown, not assumed to be an array", () => {
  expect(categories("export const f = (repo: any) => { repo.find(); repo.delete() }")).toEqual(["unknown", "unknown"]);
});

test("only writes to shared state are inherited by callers", () => {
  const inherited = (source: string) =>
    findEdges("a.ts", source).filter((e) => e.fn === "caller").map((e) => e.category);
  expect(inherited("const caller = () => { const seen = new Set(); const add = () => seen.add(1); add(); }")).toEqual([]);
  expect(inherited("let n = 0; const bump = () => { n++ }; const caller = () => bump();")).toEqual(["mutation"]);
});

test("platform writes keep one category", () => {
  expect(categories("export const f = () => { document.title = 'x' }")).toEqual(["dom"]);
});
