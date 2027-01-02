import * as Schema from "effect/Schema";
import { expect, test } from "vitest";
import { BoundaryBaselineSchema, compareBaseline, createBaseline } from "../src/baseline.js";
import type { BoundaryViolation } from "../src/policy.js";

const violation = (line: number): BoundaryViolation => ({
  rule: "domain-no-io",
  severity: "warning",
  file: "src/domain/user.ts",
  fn: "loadUser",
  primitive: "fetch",
  category: "network",
  confidence: "high",
  line,
  message: "No network in domain.",
});

test("baseline identity ignores line shifts and separates new findings", () => {
  const baseline = createBaseline([violation(7)]);
  const comparison = compareBaseline([violation(12), {
    ...violation(3),
    fn: "saveUser",
    primitive: "writeFile",
    category: "fs",
  }], baseline);
  expect(comparison.baselineViolations).toHaveLength(1);
  expect(comparison.newViolations.map((item) => item.fn)).toEqual(["saveUser"]);
});

test("baseline identity is collision-free when fields contain separators", () => {
  const first = { ...violation(1), rule: "a|b", file: "c" };
  const second = { ...violation(2), rule: "a", file: "b|c" };
  const baseline = createBaseline([first]);
  const comparison = compareBaseline([first, second], baseline);

  expect(baseline.entries).toHaveLength(1);
  expect(comparison.baselineViolations).toHaveLength(1);
  expect(comparison.newViolations).toHaveLength(1);
});

test("baseline schema rejects invalid versions and categories", () => {
  expect(() => Schema.decodeUnknownSync(BoundaryBaselineSchema)({
    version: 2,
    entries: [],
  })).toThrow();
  expect(() => Schema.decodeUnknownSync(BoundaryBaselineSchema)({
    version: 1,
    entries: [{ rule: "x", file: "a.ts", fn: "run", primitive: "fetch", category: "invalid" }],
  })).toThrow();
});
