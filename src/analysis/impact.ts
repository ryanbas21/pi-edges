import { functionId, type Edge, type FunctionId, functionKey } from "../effects/edge.js";
import type { LinkedProject } from "./link.js";

export interface ImpactCaller extends FunctionId {
  readonly depth: number;
  readonly callSites: ReadonlyArray<number>;
}

export interface ImpactResult {
  target: FunctionId;
  effects: ReadonlyArray<Edge>;
  callers: ReadonlyArray<ImpactCaller>;
}

/** Find all statically resolved callers, nearest first, including transitive callers. */
export const impactAnalysis = (linked: LinkedProject, file: string, fn: string): ImpactResult => {
  const target = functionId(file, fn);
  const reverse = new Map<string, Array<{ from: FunctionId; line: number }>>();
  for (const call of linked.calls) {
    const key = functionKey(call.to);
    const callers = reverse.get(key) ?? [];
    callers.push({ from: call.from, line: call.line });
    reverse.set(key, callers);
  }

  const seen = new Set([functionKey(target)]);
  const queue: Array<{ id: FunctionId; depth: number }> = [{ id: target, depth: 0 }];
  const found = new Map<string, FunctionId & { depth: number; callSites: number[] }>();
  while (queue.length) {
    const current = queue.shift()!;
    for (const call of reverse.get(functionKey(current.id)) ?? []) {
      const key = functionKey(call.from);
      if (key === functionKey(target)) continue;
      const existing = found.get(key);
      if (existing) {
        existing.callSites.push(call.line);
        continue;
      }
      const depth = current.depth + 1;
      found.set(key, { ...call.from, depth, callSites: [call.line] });
      if (!seen.has(key)) {
        seen.add(key);
        queue.push({ id: call.from, depth });
      }
    }
  }

  const callers = [...found.values()]
    .map((caller) => ({ ...functionId(caller.file, caller.fn), depth: caller.depth, callSites: [...new Set(caller.callSites)].sort((a, b) => a - b) }))
    .sort((a, b) => a.depth - b.depth || a.file.localeCompare(b.file) || a.fn.localeCompare(b.fn));
  const effects = (linked.edges.get(file) ?? []).filter((edge) => edge.fn === fn);
  return { target, effects, callers };
};
