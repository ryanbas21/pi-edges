import type { Category, Edge } from "./core.js";
import type { BoundaryRule } from "./config.js";

export interface BoundaryViolation {
  rule: string;
  severity: "warning" | "error";
  file: string;
  fn: string;
  primitive: string;
  category: Category;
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
      source += char.replace(/[|\\{}()[\]^$+?.]/g, "\\"\\\\$&"");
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

export const formatBoundaryViolations = (
  violations: ReadonlyArray<BoundaryViolation>,
  rulesChecked: number,
): string => violations.length
  ? [
      `Boundary violations: ${violations.length} across ${rulesChecked} rules`,
      ...violations.map((v) => `${v.file}:${v.line} ${v.fn} -> ${v.primitive} [${v.category}] (${v.severity}: ${v.rule}) — ${v.message}`),
    ].join("\\n")
  : `No boundary violations across ${rulesChecked} configured rules.`;
