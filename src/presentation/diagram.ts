import { functionId, type Category, type Confidence, type FunctionId, functionKey, toFinding } from "../effects/edge.js";
import type { LinkedProject } from "../analysis/link.js";

const label = (value: string) => value.replace(/["\r\n]/g, " ").replace(/[<>]/g, "");

/** Render a bounded Mermaid flowchart of resolved calls and terminal effects. */
export const toMermaid = (
  linked: LinkedProject,
  cwd: string,
  maxFunctions = 250,
): string => {
  const functions = new Map<string, FunctionId>();
  const add = (id: FunctionId) => functions.set(functionKey(id), id);
  for (const call of linked.calls) {
    add(call.from);
    add(call.to);
  }
  const terminal: Array<{ from: FunctionId; primitive: string; category: Category; confidence: Confidence; line: number }> = [];
  for (const [file, edges] of linked.edges) {
    for (const edge of edges) {
      if (edge._tag === "Call") continue; // already drawn as a call
      const from = functionId(file, edge.fn);
      add(from);
      terminal.push({ from, ...toFinding(edge, file) });
    }
  }

  const sorted = [...functions].sort(([, a], [, b]) => a.file.localeCompare(b.file) || a.fn.localeCompare(b.fn));
  const truncated = sorted.length > maxFunctions;
  const included = sorted.slice(0, maxFunctions);
  const ids = new Map(included.map(([key], index) => [key, `f${index}`]));
  const lines = ["flowchart LR"];
  for (const [key, { file, fn }] of included) {
    const relative = cwd ? file.startsWith(cwd) ? file.slice(cwd.length).replace(/^\//, "") : file : file;
    lines.push(`  ${ids.get(key)}["${label(relative)}#${label(fn)}"]`);
  }
  for (const call of linked.calls) {
    const from = ids.get(functionKey(call.from));
    const to = ids.get(functionKey(call.to));
    if (from && to) lines.push(`  ${from} -->|L${call.line}|` + ` ${to}`);
  }

  const effectIds = new Map<string, string>();
  for (const edge of terminal) {
    const from = ids.get(functionKey(edge.from));
    if (!from) continue;
    const key = `${edge.category}|${edge.confidence}|${edge.primitive}`;
    let effectId = effectIds.get(key);
    if (!effectId) {
      effectId = `e${effectIds.size}`;
      effectIds.set(key, effectId);
      lines.push(`  ${effectId}(["${label(edge.category)}/${label(edge.confidence)}: ${label(edge.primitive)}"])`);
    }
    lines.push(`  ${from} -->|L${edge.line}| ${effectId}`);
  }
  if (truncated) lines.push(`  %% Truncated to ${maxFunctions} function nodes; filter the project to render a smaller graph.`);
  return lines.join("\n");
};
