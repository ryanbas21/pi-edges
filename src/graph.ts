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
  const direct = new Map<string, Set<Category>>();
  const concrete = new Map<string, Set<Category>>();
  const unknown = new Set<string>();
  const idByKey = new Map<string, FunctionId>();
  const keyOf = (id: FunctionId) => {
    const key = functionKey(id);
    idByKey.set(key, id);
    return key;
  };
  const categoriesOf = (map: Map<string, Set<Category>>, id: FunctionId) => {
    const key = keyOf(id);
    return map.get(key) ?? map.set(key, new Set()).get(key)!;
  };

  for (const finding of known) {
    categoriesOf(direct, finding.at).add(finding.category);
    if (finding.category === "unknown") unknown.add(keyOf(finding.at));
    else categoriesOf(concrete, finding.at).add(finding.category);
  }

  // First propagate concrete effects. Unknown findings are deliberately kept
  // out of this pass: a callee may acquire a concrete effect later in the pass,
  // and an already-propagated unknown must not become a stale false positive.
  let changed = true;
  while (changed) {
    changed = false;
    for (const { from, to } of calls) {
      const target = concrete.get(keyOf(to));
      if (!target) continue;
      const source = categoriesOf(concrete, from);
      for (const category of target) {
        if (source.has(category)) continue;
        source.add(category);
        changed = true;
      }
    }
  }

  // Unknown propagates only through functions with no known concrete effects.
  // This pass also reaches a fixed point, including across recursive call chains.
  changed = true;
  while (changed) {
    changed = false;
    for (const { from, to } of calls) {
      const targetKey = keyOf(to);
      if ((concrete.get(targetKey)?.size ?? 0) > 0 || !unknown.has(targetKey)) continue;
      const sourceKey = keyOf(from);
      if (unknown.has(sourceKey)) continue;
      unknown.add(sourceKey);
      changed = true;
    }
  }

  const allCategories = (id: FunctionId): ReadonlySet<Category> => {
    const key = keyOf(id);
    const result = new Set(concrete.get(key) ?? []);
    if (unknown.has(key)) result.add("unknown");
    return result;
  };

  // Materialize one inherited edge per caller/category, after the final
  // categories are known, so results do not depend on call ordering.
  const emitted = new Set<string>();
  const inherited: Inherited[] = [];
  for (const { from, to, line } of calls) {
    const fromKey = keyOf(from);
    const targetCategories = allCategories(to);
    for (const category of targetCategories) {
      if (category === "unknown" && targetCategories.size > 1) continue;
      if (direct.get(fromKey)?.has(category)) continue;
      const emittedKey = JSON.stringify([fromKey, category]);
      if (emitted.has(emittedKey)) continue;
      emitted.add(emittedKey);
      const confidence = category === "unknown" ? "low" : "medium";
      inherited.push({
        file: from.file,
        edge: { _tag: "Call", fn: from.fn, target: to, category, confidence, line },
      });
    }
  }
  return inherited;
};
