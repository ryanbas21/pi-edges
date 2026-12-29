import type { Category, Confidence, Edge } from "./core.js";

export interface TraceStep {
  file: string;
  fn: string;
  line: number;
}

export interface EffectTrace {
  category: Category;
  steps: ReadonlyArray<TraceStep>;
  effect: { primitive: string; confidence: Confidence; line: number };
}

type Graph = ReadonlyMap<string, ReadonlyArray<Edge>>;

const callee = (primitive: string, file: string, graph: Graph): { file: string; fn: string } | undefined => {
  if (!primitive.endsWith("()")) return undefined;
  const name = primitive.slice(0, -2);
  const separator = name.lastIndexOf("#");
  if (separator >= 0) {
    const targetFile = name.slice(0, separator);
    const targetFn = name.slice(separator + 1);
    return graph.has(targetFile) && graph.get(targetFile)!.some((edge) => edge.fn === targetFn)
      ? { file: targetFile, fn: targetFn }
      : undefined;
  }
  return graph.get(file)?.some((edge) => edge.fn === name) ? { file, fn: name } : undefined;
};

/**
 * Find concrete paths from a function to terminal effect primitives.
 * The linked graph stores inherited effects as call-site edges, so following
 * those edges reconstructs a human-readable route without re-parsing source.
 */
export const traceEffects = (
  graph: Graph,
  file: string,
  fn: string,
  onlyCategory?: Category,
): EffectTrace[] => {
  const visit = (
    currentFile: string,
    currentFn: string,
    category: Category,
    seen: ReadonlySet<string>,
  ): EffectTrace[] => {
    const key = `${currentFile}#${currentFn}`;
    if (seen.has(key)) return [];
    const nextSeen = new Set(seen).add(key);
    const edges = graph.get(currentFile)?.filter((edge) => edge.fn === currentFn && edge.category === category) ?? [];
    return edges.flatMap((edge) => {
      const target = callee(edge.primitive, currentFile, graph);
      if (target) {
        const nested = visit(target.file, target.fn, category, nextSeen);
        if (nested.length) {
          return nested.map((trace) => ({
            ...trace,
            steps: [{ file: currentFile, fn: currentFn, line: edge.line }, ...trace.steps],
          }));
        }
      }
      return [{
        category,
        steps: [{ file: currentFile, fn: currentFn, line: edge.line }],
        effect: { primitive: edge.primitive, confidence: edge.confidence, line: edge.line },
      }];
    });
  };

  const categories = [...new Set(
    (graph.get(file) ?? [])
      .filter((edge) => edge.fn === fn && (onlyCategory === undefined || edge.category === onlyCategory))
      .map((edge) => edge.category),
  )];
  const traces = categories.flatMap((category) => visit(file, fn, category, new Set()));
  const unique = new Map<string, EffectTrace>();
  for (const trace of traces) {
    const key = `${trace.category}|${trace.steps.map((step) => `${step.file}#${step.fn}:${step.line}`).join(">") }|${trace.effect.primitive}:${trace.effect.line}`;
    unique.set(key, trace);
  }
  return [...unique.values()];
};
