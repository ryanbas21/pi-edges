import path from "node:path";
import { expect, test } from "vitest";
import { analyze } from "../src/analysis/core.js";
import { linkDetailed } from "../src/analysis/link.js";
import { architecturalChangeReport } from "../src/analysis/change-report.js";
import { impactAnalysis } from "../src/analysis/impact.js";

const link = (sources: Readonly<Record<string, string>>) => {
  const root = "/project";
  const facts = new Map(Object.entries(sources).map(([file, source]) => {
    const absolute = path.join(root, file);
    return [absolute, analyze(absolute, source)] as const;
  }));
  return linkDetailed(facts, (from, specifier) => path.resolve(path.dirname(from), specifier));
};

test("reports a pure function gaining a clock dependency and counts callers", () => {
  const before = link({
    "expiry.ts": "export const calculateExpiry = (ttl: number) => ttl;",
    "app.ts": "import { calculateExpiry } from './expiry.js'; export const a = () => calculateExpiry(1); export const b = () => calculateExpiry(2); export const c = () => calculateExpiry(3); export const d = () => calculateExpiry(4);",
  });
  const after = link({
    "expiry.ts": "export const calculateExpiry = (ttl: number) => Date.now() + ttl;",
    "app.ts": "import { calculateExpiry } from './expiry.js'; export const a = () => calculateExpiry(1); export const b = () => calculateExpiry(2); export const c = () => calculateExpiry(3); export const d = () => calculateExpiry(4);",
  });

  const report = architecturalChangeReport(before, after, (file) => path.relative("/project", file));

  expect(report).toContain("ARCHITECTURAL CHANGE DETECTED");
  expect(report).toContain("Function: expiry.ts#calculateExpiry");
  expect(report).toContain("Before:\n  Pure function");
  expect(report).toContain("After:\n  Depends on system clock");
  expect(report).toContain("Effect:\n  Date.now (clock)");
  expect(report).toContain("Impact:\n  4 resolved callers (4 direct, 0 transitive)");
  expect(report).toContain("Pass the current timestamp");
  expect(report).toContain("Confidence:\n  High");
});

test("does not call a function pure when its previous analysis had unresolved calls", () => {
  const before = link({
    "expiry.ts": "export const calculateExpiry = (ttl: number) => mystery(ttl);",
  });
  const after = link({
    "expiry.ts": "export const calculateExpiry = (ttl: number) => mystery(ttl) + Date.now();",
  });

  const report = architecturalChangeReport(before, after);

  expect(report).toContain("Before:\n  Unresolved dependencies");
  expect(report).toContain("Confidence:\n  Medium");
  expect(report).not.toContain("Pure function");
});

test("does not report an effect that already existed", () => {
  const snapshot = link({
    "expiry.ts": "export const calculateExpiry = (ttl: number) => Date.now() + ttl;",
  });
  expect(architecturalChangeReport(snapshot, snapshot)).toBeUndefined();
});


test("recursive calls do not count the target as its own caller", () => {
  const linked = link({
    "recursive.ts": "export const loop = (n: number): number => n > 0 ? loop(n - 1) : 0;",
  });
  expect(linked.calls.some((call) => call.from.fn === "loop" && call.to.fn === "loop")).toBe(true);
  expect(impactAnalysis(linked, "/project/recursive.ts", "loop").callers).toEqual([]);
});
