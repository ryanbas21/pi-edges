import path from "node:path";
import { expect, test } from "vitest";
import { analyze } from "../src/analysis/core.js";
import { impactAnalysis } from "../src/analysis/impact.js";
import { linkDetailed } from "../src/analysis/link.js";

test("finds direct and transitive callers across imported modules", () => {
  const root = "/project";
  const db = path.join(root, "db.ts");
  const service = path.join(root, "service.ts");
  const app = path.join(root, "app.ts");
  const facts = new Map([
    [db, analyze(db, "export const save = () => 1;")],
    [service, analyze(service, "import { save } from './db.js'; export const create = () => save();")],
    [app, analyze(app, "import { create } from './service.js'; export const handle = () => create();")],
  ]);
  const linked = linkDetailed(facts, (from, specifier) => path.resolve(path.dirname(from), specifier));
  const result = impactAnalysis(linked, db, "save");
  expect(result.callers).toEqual([
    { file: service, fn: "create", depth: 1, callSites: [1] },
    { file: app, fn: "handle", depth: 2, callSites: [1] },
  ]);
});

test("terminates on recursive call graphs and reports target effects", () => {
  const file = "/project/a.ts";
  const facts = new Map([[file, analyze(file, "export const target = () => fetch('/x'); export const caller = () => target(); export const loop = () => caller() || loop();")]]);
  const linked = linkDetailed(facts, (from, specifier) => path.resolve(path.dirname(from), specifier));
  const result = impactAnalysis(linked, file, "target");
  expect(result.effects.some((edge) => edge.category === "network")).toBe(true);
  expect(result.callers.map((caller) => caller.fn)).toContain("caller");
});
