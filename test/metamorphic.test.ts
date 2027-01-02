import { posix } from "node:path";
import { expect, test } from "vitest";
import { analyze } from "../src/core.js";
import { primitiveOf } from "../src/effects/edge.js";
import { linkDetailed } from "../src/link.js";

const join = (from: string, specifier: string) =>
  posix.join(posix.dirname(from), specifier);

const project = (files: Record<string, string>) =>
  linkDetailed(
    new Map(Object.entries(files).map(([file, source]) => [file, analyze(file, source)])),
    join,
  );

const directEffects = (file: string, source: string) =>
  analyze(file, source).edges
    .filter((edge) => edge._tag === "Direct")
    .map((edge) => ({
      fn: edge.fn,
      primitive: primitiveOf(edge, file),
      category: edge.category,
    }));

test("renaming a local variable does not change effect classification", () => {
  const before = "export const load = () => { const response = fetch('/api'); return response; };";
  const after = "export const load = () => { const result = fetch('/api'); return result; };";

  expect(directEffects("/src/app.ts", after)).toEqual(directEffects("/src/app.ts", before));
});

test("adding an irrelevant comment does not change effect classification", () => {
  const source = "export const load = () => fetch('/api');";
  const withComment = "// This comment documents the module.\n\n" + source;

  expect(directEffects("/src/app.ts", withComment)).toEqual(directEffects("/src/app.ts", source));
});

test("moving a function to another file preserves its direct effect category", () => {
  const source = "export const load = () => fetch('/api');";

  expect(directEffects("/src/old/location.ts", source).map((edge) => edge.category))
    .toEqual(directEffects("/src/new/location.ts", source).map((edge) => edge.category));
});

test("adding a barrel re-export preserves cross-file effect propagation", () => {
  const withoutBarrel = project({
    "/src/db.ts": "export const save = () => fetch('/api');",
    "/src/app.ts": "import { save } from './db.js'; export const run = () => save();",
  });
  const withBarrel = project({
    "/src/db.ts": "export const save = () => fetch('/api');",
    "/src/index.ts": "export { save } from './db.js';",
    "/src/app.ts": "import { save } from './index.js'; export const run = () => save();",
  });

  const inherited = (linked: ReturnType<typeof project>) =>
    linked.edges.get("/src/app.ts")
      ?.filter((edge) => edge.fn === "run")
      .map((edge) => edge.category);

  expect(inherited(withBarrel)).toEqual(inherited(withoutBarrel));
  expect(inherited(withBarrel)).toContain("network");
});
