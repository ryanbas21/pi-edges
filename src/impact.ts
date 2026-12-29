import type { Edge } from "./core.js";
import type { LinkedProject } from "./link.js";

export interface ImpactCaller {
  file: string;
  fn: string;
  depth: number;
  callSites: ReadonlyArray<number>;
}

export interface ImpactResult {
  target: { file: string; fn: string };
  effects: ReadonlyArray<Edge>;
  callers: ReadonlyArray<ImpactCaller>;
}

const splitId = (id: string): { file: string; fn: string } => {
  const separator = id.lastIndexOf("#");
  return { file: id.slice(0, separator), fn: id.slice(separator + 1) };
};

/** Find all statically resolved callers, nearest first, including transitive callers. */
export const impactAnalysis = (linked: LinkedProject, file: string, fn: string): ImpactResult => {
  const targetId = `${file}#${fn}`;
  const reverse = new Map<string, Array<{ from: string; line: number }>>();
  for (const call of linked.calls) {
    const callers = reverse.get(call.to) ?? [];
    callers.push({ from: call.from, line: call.line });
    reverse.set(call.to, callers);
  }

  const seen = new Set([targetId]);
  const queue: Array<{ id: string; depth: number }> = [{ id: targetId, depth: 0 }];
  const found = new Map<string, { depth: number; callSites: number[] }>();
  while (queue.length) {
    const current = queue.shift()!;
    for (const call of reverse.get(current.id) ?? []) {
      const existing = found.get(call.from);
      if (existing) {
        existing.callSites.push(call.line);
        continue;
      }
      const depth = current.depth + 1;
      found.set(call.from, { depth, callSites: [call.line] });
      if (!seen.has(call.from)) {
        seen.add(call.from);
        queue.push({ id: call.from, depth });
      }
    }
  }

  const callers = [...found.entries()]
    .map(([id, value]) => ({ ...splitId(id), ...value, callSites: [...new Set(value.callSites)].sort((a, b) => a - b) }))
    .sort((a, b) => a.depth - b.depth || a.file.localeCompare(b.file) || a.fn.localeCompare(b.fn));
  const effects = (linked.edges.get(file) ?? []).filter((edge) => edge.fn === fn);
  return { target: { file, fn }, effects, callers };
};
