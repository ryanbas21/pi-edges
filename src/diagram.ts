import type { LinkedProject } from "./link.js";

const splitId = (id: string) => {
  const separator = id.lastIndexOf("#");
  return { file: id.slice(0, separator), fn: id.slice(separator + 1) };
};

const label = (value: string) => value.replace(/["\r\n]/g, " ").replace(/[<>]/g, "");

const callPrimitive = (from: string, to: string) => {
  const source = splitId(from);
  const target = splitId(to);
  return source.file === target.file ? `${target.fn}()` : `${target.file}#${target.fn}()`;
};

/** Render a bounded Mermaid flowchart of resolved calls and terminal effects. */
export const toMermaid = (
  linked: LinkedProject,
  cwd: string,
  maxFunctions = 250,
): string => {
  const functionNames = new Set<string>();
  for (const call of linked.calls) {
    functionNames.add(call.from);
    functionNames.add(call.to);
  }
  const terminal: Array<{ from: string; primitive: string; category: string; confidence: string; line: number }> = [];
  for (const [file, edges] of linked.edges) {
    for (const edge of edges) {
      const from = `${file}#${edge.fn}`;
      const isCall = linked.calls.some((call) =>
        call.from === from && call.line === edge.line && callPrimitive(call.from, call.to) === edge.primitive,
      );
      if (!isCall) {
        functionNames.add(from);
        terminal.push({ from, primitive: edge.primitive, category: edge.category, confidence: edge.confidence, line: edge.line });
      }
    }
  }

  const sortedFunctions = [...functionNames].sort();
  const truncated = sortedFunctions.length > maxFunctions;
  const included = new Set(sortedFunctions.slice(0, maxFunctions));
  const ids = new Map([...included].map((id, index) => [id, `f${index}`]));
  const lines = ["flowchart LR"];
  for (const [name, id] of ids) {
    const { file, fn } = splitId(name);
    const relative = cwd ? file.startsWith(cwd) ? file.slice(cwd.length).replace(/^\//, "") : file : file;
    lines.push(`  ${id}["${label(relative)}#${label(fn)}"]`);
  }
  for (const call of linked.calls) {
    const from = ids.get(call.from);
    const to = ids.get(call.to);
    if (from && to) lines.push(`  ${from} -->|L${call.line}|` + ` ${to}`);
  }

  const effectIds = new Map<string, string>();
  for (const edge of terminal) {
    const from = ids.get(edge.from);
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
