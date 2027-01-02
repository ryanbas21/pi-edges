import { expect, test } from "vitest";
import { explainUnresolvedCall, explainUnresolvedImport } from "../src/presentation/unresolved.js";
import { analyze } from "../src/analysis/core.js";
import { linkDetailed } from "../src/analysis/link.js";

const base = {
  from: { file: "/src/app.ts", fn: "run" },
  local: "load",
  specifier: "./service.js",
  line: 12,
};

test("unresolved calls explain that unknown behavior is not proof of purity", () => {
  const explanation = explainUnresolvedCall();
  expect(explanation.reason).toContain("No statically-resolved function target");
  expect(explanation.nextStep).toContain("Treat the caller as having unknown behavior");
});

test.each([
  ["MissingModule", { ...base, _tag: "MissingModule" as const }],
  ["MissingExport", { ...base, _tag: "MissingExport" as const }],
  ["AmbiguousExport", { ...base, _tag: "AmbiguousExport" as const, candidates: [] }],
  ["CyclicExport", { ...base, _tag: "CyclicExport" as const }],
] as const)("explains %s import resolution with a concrete next step", (_tag, resolution) => {
  const explanation = explainUnresolvedImport(resolution);
  expect(explanation.reason.length).toBeGreaterThan(20);
  expect(explanation.nextStep.length).toBeGreaterThan(20);
});


const linked = (files: Record<string, string>) => {
  const facts = new Map(Object.entries(files).map(([file, source]) => [file, analyze(file, source)] as const));
  return linkDetailed(facts, (from, specifier) => new URL(specifier, `file://${from}`).pathname);
};

test("namespace import failures retain the called member for diagnostics and deduplication", () => {
  const project = linked({
    "/src/app.ts": 'import * as repo from "./repo.js"; export const run = () => repo.save();',
  });
  const resolution = project.importResolutions.find((item) => item._tag === "MissingModule");
  expect(resolution).toMatchObject({ local: "repo", callee: "save", exported: "save" });
  const unresolved = project.edges.get("/src/app.ts")?.filter((edge) => edge._tag === "Unresolved");
  expect(unresolved?.map((edge) => edge.callee)).toContain("save");
});

test("aliased named imports explain the exported name, not the local alias", () => {
  const project = linked({
    "/src/app.ts": 'import { missing as load } from "./service.js"; export const run = () => load();',
    "/src/service.ts": "export const present = () => 1;",
  });
  const resolution = project.importResolutions.find((item) => item._tag === "MissingExport");
  expect(resolution).toMatchObject({ local: "load", callee: "load", exported: "missing" });
  if (resolution?._tag === "MissingExport") {
    expect(explainUnresolvedImport(resolution).reason).toContain('"missing"');
    expect(explainUnresolvedImport(resolution).reason).not.toContain('"load"');
  }
});


test("a cyclic star-export branch prevents claiming a unique matching export", () => {
  const project = linked({
    "/src/app.ts": 'import { save } from "./barrel.js"; export const run = () => save();',
    "/src/barrel.ts": 'export * from "./impl.js"; export * from "./cycle-a.js";',
    "/src/impl.ts": "export const save = () => 1;",
    "/src/cycle-a.ts": 'export * from "./cycle-b.js"; export * from "./other.js";',
    "/src/cycle-b.ts": 'export * from "./cycle-a.js";',
    "/src/other.ts": "export const save = () => 2;",
  });
  const resolution = project.importResolutions.find((item) => item._tag === "CyclicExport");
  expect(resolution).toMatchObject({ _tag: "CyclicExport", exported: "save" });
  expect(project.edges.get("/src/app.ts")?.some((edge) =>
    edge._tag === "Unresolved" && edge.callee === "save" && edge.category === "unknown",
  )).toBe(true);
});
