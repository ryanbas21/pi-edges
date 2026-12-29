import { expect, test } from "vitest";
import { checkBoundaries, formatBoundaryViolations } from "../src/policy.js";

test("matches project-relative glob rules and reports structured violations", () => {
  const graph = new Map([
    ["/repo/src/domain/user.ts", [
      { fn: "loadUser", primitive: "fetch", category: "network" as const, line: 7 },
      { fn: "loadUser", primitive: "console", category: "console" as const, line: 8 },
    ]],
    ["/repo/src/infrastructure/api.ts", [
      { fn: "getUser", primitive: "fetch", category: "network" as const, line: 3 },
    ]],
  ]);
  const rules = [{
    name: "domain-no-network",
    include: ["src/domain/**/*.ts"],
    forbid: ["network"] as const,
    severity: "error" as const,
    message: "Inject a network capability instead.",
  }];
  const violations = checkBoundaries(graph, rules, (file) => file.replace("/repo/", ""));
  expect(violations).toEqual([{
    rule: "domain-no-network",
    severity: "error",
    file: "src/domain/user.ts",
    fn: "loadUser",
    primitive: "fetch",
    category: "network",
    line: 7,
    message: "Inject a network capability instead.",
  }]);
  expect(formatBoundaryViolations(violations, 1)).toContain("Boundary violations: 1 across 1 rules");
});

test("reports a clean result when no rule matches", () => {
  expect(formatBoundaryViolations([], 0)).toBe("No boundary violations across 0 configured rules.");
});
