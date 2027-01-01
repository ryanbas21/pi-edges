import { expect, test } from "vitest";
import { applySuppressions, checkBoundaries, formatBoundaryViolations } from "../src/presentation/policy.js";
import { glob } from "../src/project/glob.js";

test("matches project-relative glob rules and reports structured violations", () => {
  const graph = new Map([
    ["/repo/src/domain/user.ts", [
      { _tag: "Direct" as const, fn: "loadUser", primitive: "fetch", category: "network" as const, confidence: "high" as const, line: 7 },
      { _tag: "Direct" as const, fn: "loadUser", primitive: "console", category: "console" as const, confidence: "high" as const, line: 8 },
    ]],
    ["/repo/src/infrastructure/api.ts", [
      { _tag: "Direct" as const, fn: "getUser", primitive: "fetch", category: "network" as const, confidence: "high" as const, line: 3 },
    ]],
  ]);
  const rules = [{
    name: "domain-no-network",
    include: [glob("src/domain/**/*.ts")],
    forbid: ["network"] as const,
    severity: "error" as const,
    message: "Inject a network capability instead.",
  }];
  const violations = checkBoundaries(graph, rules, (file) => file.replace("/repo/", ""));
  expect(violations).toHaveLength(1);
  expect(violations[0]?.file).toBe("src/domain/user.ts");
  expect(violations[0]?.confidence).toBe("high");
  expect(formatBoundaryViolations(violations, [], [], 1)).toContain("1 new, 0 baseline, 0 suppressed");
});

test("suppresses only matching findings and keeps reasons visible", () => {
  const graph = new Map([["/repo/src/domain/user.ts", [
    { _tag: "Direct" as const, fn: "loadUser", primitive: "fetch", category: "network" as const, confidence: "high" as const, line: 7 },
    { _tag: "Direct" as const, fn: "saveUser", primitive: "writeFile", category: "fs" as const, confidence: "high" as const, line: 9 },
  ]]]);
  const violations = checkBoundaries(graph, [{
    name: "domain-no-io",
    include: [glob("src/domain/**")],
    forbid: ["network", "fs"] as const,
  }], (file) => file.replace("/repo/", ""));
  const result = applySuppressions(violations, [{
    rule: "domain-no-io",
    file: glob("src/domain/user.ts"),
    fn: "loadUser",
    primitive: "fetch",
    reason: "Temporary migration exception.",
  }]);
  expect(result.active.map((v) => v.fn)).toEqual(["saveUser"]);
  expect(result.suppressed[0]?.reason).toBe("Temporary migration exception.");
  expect(formatBoundaryViolations(result.active, [], result.suppressed, 1)).toContain("suppressed: Temporary migration exception.");
});
