// Pure call-graph propagation. Knows nothing about syntax or files.
import type { Edge } from "./core.js";

export interface Call { from: string; to: string; line: number }

// Effects a caller inherits from its callees, one per function and category.
// Runs to a fixed point, so recursion and cycles terminate.
export const taint = (direct: ReadonlyArray<Edge>, calls: ReadonlyArray<Call>): Edge[] => {
  const categories = new Map<string, Set<Edge["category"]>>();
  const of = (fn: string) => categories.get(fn) ?? categories.set(fn, new Set()).get(fn)!;
  direct.forEach((e) => of(e.fn).add(e.category));
  const inherited: Edge[] = [];
  let changed = true;
  while (changed) {
    changed = false;
    for (const { from, to, line } of calls) {
      const targetCategories = of(to);
      for (const category of targetCategories) {
        if (of(from).has(category)) continue;
        // Unresolved calls are not concrete effects. Duplicate unknown edges
        // may be masked, but they must never block known effect propagation.
        const masked = category === "unknown" && targetCategories.size > 1;
        if (masked) continue;
        of(from).add(category);
        inherited.push({ fn: from, primitive: `${to}()`, category, confidence: category === "unknown" ? "low" : "medium", line });
        changed = true;
      }
    }
  }
  return inherited;
};
