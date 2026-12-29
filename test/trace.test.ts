import path from "node:path";
import { expect, test } from "vitest";
import { analyze } from "../src/core.js";
import { link } from "../src/link.js";
import { traceEffects } from "../src/trace.js";

test("traces an imported call to its direct network effect", () => {
  const root = "/project";
  const db = path.join(root, "db.ts");
  const app = path.join(root, "app.ts");
  const facts = new Map([
    [db, analyze(db, "export const save = () => fetch('/api');")],
    [app, analyze(app, "import { save } from './db.js'; export const handle = () => save();")],
  ]);
  const graph = link(facts, (from, specifier) => path.resolve(path.dirname(from), specifier));
  const traces = traceEffects(graph, app, "handle");
  expect(traces).toHaveLength(1);
  expect(traces[0]).toMatchObject({
    category: "network",
    steps: [
      { file: app, fn: "handle", line: 1 },
      { file: db, fn: "save", line: 1 },
    ],
    effect: { primitive: "fetch", confidence: "high", line: 1 },
  });
});

test("returns no traces for missing functions and supports category filtering", () => {
  const file = "/project/a.ts";
  const facts = new Map([[file, analyze(file, "export const run = () => { fetch('/x'); console.log('x'); };")]]);
  const graph = link(facts, (from, specifier) => path.resolve(path.dirname(from), specifier));
  expect(traceEffects(graph, file, "missing")).toEqual([]);
  expect(traceEffects(graph, file, "run", "console")).toHaveLength(1);
});
