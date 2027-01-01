import { expect, test } from "vitest";
import { analyzeDesign } from "../src/analysis/design.js";
import type { Finding } from "../src/effects/edge.js";

const finding = (
  fn: string,
  primitive: string,
  category: Finding["category"],
  confidence: Finding["confidence"] = "high",
): Finding => ({ fn, primitive, category, confidence, line: 1 });

test("design analysis returns enriched immutable facts for each function", () => {
  const model = analyzeDesign([
    {
      file: "clock.ts",
      edges: [
        finding("stamp", "Date.now", "clock"),
        finding("stamp", "Math.random", "random"),
        finding("load", "fetch", "network"),
        finding("load", "db.save()", "fs", "medium"),
        finding("load", "unknown()", "unknown", "low"),
      ],
    },
  ]);

  const stamp = model.functions.find((fn) => fn.id === "clock.ts#stamp");
  const load = model.functions.find((fn) => fn.id === "clock.ts#load");

  expect(stamp?.injections).toEqual([
    { category: "clock", value: "now" },
    { category: "random", value: "ids" },
  ]);
  expect(stamp?.pureAfterInjection).toBe(true);
  expect(load?.injections).toEqual([{ category: "network", value: "responses" }]);
  expect(load?.pureAfterInjection).toBe(false);
  expect(load?.inherited).toHaveLength(1);
  expect(load?.unresolved).toHaveLength(1);
  expect(model.coreCandidates.map((fn) => fn.id)).toEqual(["clock.ts#stamp"]);
  expect(model.injectionCandidates.map((fn) => fn.id)).toEqual(["clock.ts#stamp", "clock.ts#load"]);
  expect(model.effectFiles).toEqual(["clock.ts"]);
});

test("empty, unresolved-only, and missing files remain distinct facts", () => {
  const model = analyzeDesign([
    { file: "pure.ts", edges: [] },
    { file: "unknown.ts", edges: [finding("run", "opaque()", "unknown", "low")] },
  ], ["missing.ts"]);

  expect(model.files.map((file) => [file.file, file.empty, file.undetermined, file.effectful])).toEqual([
    ["pure.ts", true, false, false],
    ["unknown.ts", false, true, false],
  ]);
  expect(model.missing).toEqual(["missing.ts"]);
});

test("network response injection is an opportunity, not a pure-core candidate", () => {
  const model = analyzeDesign([
    { file: "network.ts", edges: [finding("load", "fetch", "network")] },
  ]);
  expect(model.injectionCandidates.map((fn) => fn.id)).toEqual(["network.ts#load"]);
  expect(model.coreCandidates).toEqual([]);
  expect(model.functions[0]?.pureAfterInjection).toBe(false);
});
