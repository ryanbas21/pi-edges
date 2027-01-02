import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import * as Result from "effect/Result";
import { type Category, type Confidence, type Edge, toFinding } from "../effects/edge.js";
import type { BoundaryRule, BoundarySuppression } from "../project/config.js";

export interface BoundaryViolation {
  rule: string;
  severity: "warning" | "error";
  file: string;
  fn: string;
  primitive: string;
  category: Category;
  confidence: Confidence;
  line: number;
  message: string;
}

const compareText = (a: string, b: string) => Math.sign(a.localeCompare(b)) as -1 | 0 | 1;

const byLocation = Order.combineAll<BoundaryViolation>([
  Order.mapInput(Order.make(compareText), (v) => v.file),
  Order.mapInput(Order.Number, (v) => v.line),
  Order.mapInput(Order.make(compareText), (v) => v.rule),
]);

export const checkBoundaries = (
  graph: ReadonlyMap<string, ReadonlyArray<Edge>>,
  rules: ReadonlyArray<BoundaryRule>,
  relativePath: (file: string) => string = (file) => file,
): BoundaryViolation[] => {
  const violationsIn = (rule: BoundaryRule, absolute: string, edges: ReadonlyArray<Edge>) => {
    const file = relativePath(absolute).replace(/\\/g, "/");
    if (!rule.include.some((pattern) => pattern.test(file))) return [];
    return edges
      .filter((found) => rule.forbid.includes(found.category))
      .map((found): BoundaryViolation => {
        // Project-relative, so baselines match on every machine.
        const { fn, primitive, category, confidence, line } = toFinding(found, absolute, relativePath);
        return {
          rule: rule.name,
          severity: rule.severity ?? "warning",
          file,
          fn,
          primitive,
          category,
          confidence,
          line,
          message: rule.message ?? `${category} effect is not allowed in ${file}`,
        };
      });
  };

  const violations = rules.flatMap((rule) =>
    Array.from(graph).flatMap(([absolute, edges]) => violationsIn(rule, absolute, edges)),
  );
  return Arr.sort(violations, byLocation);
};

export interface SuppressionResult {
  active: ReadonlyArray<BoundaryViolation>;
  suppressed: ReadonlyArray<BoundaryViolation & { reason: string }>;
}

const suppresses = (rule: BoundarySuppression, violation: BoundaryViolation): boolean =>
  (rule.rule === undefined || rule.rule === violation.rule) &&
  (rule.file === undefined || rule.file.test(violation.file)) &&
  (rule.fn === undefined || rule.fn === violation.fn) &&
  (rule.primitive === undefined || rule.primitive === violation.primitive) &&
  (rule.category === undefined || rule.category === violation.category);

export const applySuppressions = (
  violations: ReadonlyArray<BoundaryViolation>,
  suppressions: ReadonlyArray<BoundarySuppression>,
): SuppressionResult => {
  // partition returns the successes first, then the failures.
  const [suppressed, active] = Arr.partition(violations, (violation) => {
    const match = suppressions.find((rule) => suppresses(rule, violation));
    return match ? Result.succeed({ ...violation, reason: match.reason }) : Result.fail(violation);
  });
  return { active, suppressed };
};

export const formatBoundaryViolations = (
  newViolations: ReadonlyArray<BoundaryViolation>,
  baselineViolations: ReadonlyArray<BoundaryViolation>,
  suppressed: ReadonlyArray<BoundaryViolation & { reason: string }>,
  rulesChecked: number,
): string => {
  const lines = [
    `Boundary check: ${newViolations.length} new, ${baselineViolations.length} baseline, ${suppressed.length} suppressed across ${rulesChecked} rules`,
    ...newViolations.map((v) => `${v.file}:${v.line} ${v.fn} -> ${v.primitive} [${v.category}/${v.confidence}] (${v.severity}: ${v.rule}) — ${v.message}`),
    ...baselineViolations.map((v) => `${v.file}:${v.line} ${v.fn} -> ${v.primitive} [${v.category}/${v.confidence}] (baseline: ${v.rule})`),
    ...suppressed.map((v) => `${v.file}:${v.line} ${v.fn} -> ${v.primitive} [${v.category}/${v.confidence}] (suppressed: ${v.reason})`),
  ];
  return lines.join("\n");
};
