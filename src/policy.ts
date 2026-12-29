import type { Category, Confidence, Edge } from "./core.js";
import type { BoundaryRule, BoundarySuppression } from "./config.js";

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

const glob = (pattern: string): RegExp => {
  let source = "^";
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i]!;
    if (char === "*" && pattern[i + 1] === "*") {
      if (pattern[i + 2] === "/") {
        source += "(?:.*/)?";
        i += 2;
      } else {
        source += ".*";
        i++;
      }
    } else if (char === "*") {
      source += "[^/]*";
    } else if (char === "?") {
      source += "[^/]";
    } else {
      source += char.replace(/[|\\{}()[\]^$+?.]/g, "\\$&");
    }
  }
  return new RegExp(`${source}$`);
};

export const checkBoundaries = (
  graph: ReadonlyMap<string, ReadonlyArray<Edge>>,
  rules: ReadonlyArray<BoundaryRule>,
  relativePath: (file: string) => string = (file) => file,
): BoundaryViolation[] => {
  const violations: BoundaryViolation[] = [];
  for (const rule of rules) {
    const patterns = rule.include.map(glob);
    for (const [absolute, edges] of graph) {
      const file = relativePath(absolute).replace(/\\/g, "/");
      if (!patterns.some((pattern) => pattern.test(file))) continue;
      for (const edge of edges) {
        if (!rule.forbid.includes(edge.category)) continue;
        violations.push({
          rule: rule.name,
          severity: rule.severity ?? "warning",
          file,
          fn: edge.fn,
          primitive: edge.primitive,
          category: edge.category,
          confidence: edge.confidence,
          line: edge.line,
          message: rule.message ?? `${edge.category} effect is not allowed in ${file}`,
        });
      }
    }
  }
  return violations.sort((a, b) =>
    a.file.localeCompare(b.file) || a.line - b.line || a.rule.localeCompare(b.rule),
  );
};

export interface SuppressionResult {
  active: ReadonlyArray<BoundaryViolation>;
  suppressed: ReadonlyArray<BoundaryViolation & { reason: string }>;
}

export const applySuppressions = (
  violations: ReadonlyArray<BoundaryViolation>,
  suppressions: ReadonlyArray<BoundarySuppression>,
): SuppressionResult => {
  const active: BoundaryViolation[] = [];
  const suppressed: Array<BoundaryViolation & { reason: string }> = [];
  for (const violation of violations) {
    const match = suppressions.find((rule) =>
      (rule.rule === undefined || rule.rule === violation.rule) &&
      (rule.file === undefined || glob(rule.file).test(violation.file)) &&
      (rule.fn === undefined || rule.fn === violation.fn) &&
      (rule.primitive === undefined || rule.primitive === violation.primitive) &&
      (rule.category === undefined || rule.category === violation.category),
    );
    if (match) suppressed.push({ ...violation, reason: match.reason });
    else active.push(violation);
  }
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
