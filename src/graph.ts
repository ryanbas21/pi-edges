// Pure call-graph propagation. Knows nothing about syntax or files.
import { type Category, type FunctionId, functionKey, type ViaCall } from "./edge.js";

export interface Call { from: FunctionId; to: FunctionId; line: number }
export interface Inherited { file: string; edge: ViaCall }

// Effects a caller inherits from its callees, one per function and category.
// Runs to a fixed point, so recursion and cycles terminate.
export const taint = (
  known: ReadonlyArray<{ at: FunctionId; category: Category }>,
  calls: ReadonlyArray<Call>,
): Inherited[] => {
  const categories = new Map<string, Set<Category>>();
  const of = (id: FunctionId) => {
    const key = functionKey(id);
    return categories.get(key) ?? categories.set(key, new Set()).get(key)!;
  };
  known.forEach((k) => of(k.at).add(k.category));
  const inherited: Inherited[] = [];
  let changed = true;
  while (changed) {
    changed = false;
    for (const { from, to, line } of calls) {
      const targetCategories = of(to);
      for (const category of targetCategories) {
        if (of(from).has(category)) continue;
        // Unresolved calls are not concrete effects. Duplicate unknown edges
        // may be masked, but they must never block known effect propagation.
        if (category === "unknown" && targetCategories.size > 1) continue;
        of(from).add(category);
        const confidence = category === "unknown" ? "low" : "medium";
        inherited.push({ file: from.file, edge: { _tag: "Call", fn: from.fn, target: to, category, confidence, line } });
        changed = true;
      }
    }
  }
  return inherited;
};
