import { expect, test } from "vitest";
import { compareBaseline, createBaseline } from "../src/baseline.js";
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
