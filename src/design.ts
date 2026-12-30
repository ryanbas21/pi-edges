// Pure functional core: turns detected edges into design guidance.
// No I/O — both find_edges and the mutation-enforcement hooks consume this.
import type { Category, Edge } from "./core.js";

/** A file's edges with paths already made relative to the project root. */
export interface FileEdges {
  readonly file: string;
  readonly edges: ReadonlyArray<Edge>;
}

/** Cover pathological counts without hiding what was counted. */
const cap = <T>(items: ReadonlyArray<T>, limit: number): { shown: ReadonlyArray<T>; rest: number } => ({
  shown: items.slice(0, limit),
  rest: Math.max(0, items.length - limit),
});

/** Name the value most worth injecting to remove an effect. */
const injectable = (category: Category): string | undefined =>
  category === "clock" ? "now" :
  category === "random" ? "ids" :
  category === "network" ? "responses" : undefined;

const catLabel: Record<Category, string> = {
  network: "network",
  fs: "file",
  process: "process",
  clock: "clock",
  random: "random",
  timer: "timer",
  storage: "storage",
  dom: "dom",
  console: "logging",
  unknown: "unknown",
};

const labelOf = (edges: ReadonlyArray<Edge>): string =>
  [...new Set(edges.map((e) => catLabel[e.category]))].join("/");

interface Classified {
  readonly core: string[];
  readonly edges: string[];
  readonly unknown: string[];
  readonly effectFiles: string[];
  readonly injectCandidates: Array<{ id: string; value: string }>;
  /** No edges at all. */
  readonly empty: string[];
  /** No recognized effects, but calls the analyzer could not resolve. */
  readonly undetermined: string[];
}

const classify = (files: ReadonlyArray<FileEdges>): Classified => {
  const core: string[] = [];
  const edges: string[] = [];
  const unknown: string[] = [];
  const effectFiles = new Set<string>();
  const injectCandidates: Array<{ id: string; value: string }> = [];
  const empty: string[] = [];
  const undetermined: string[] = [];

  for (const { file, edges: all } of files) {
    if (all.length === 0) empty.push(file);
    else if (all.every((e) => e.category === "unknown")) undetermined.push(file);
    const byFn = new Map<string, Edge[]>();
    for (const e of all) {
      const group = byFn.get(e.fn) ?? [];
      group.push(e);
      byFn.set(e.fn, group);
    }
    for (const [fn, found] of byFn) {
      const id = `${file}#${fn}`;
      // Confidence records where an edge came from. The primitive's text cannot:
      // `new Date()` ends in `()` and a same-file callee has no `#`.
      const concrete = found.filter((e) => e.category !== "unknown");
      const direct = concrete.filter((e) => e.confidence === "high");
      const inherited = concrete.filter((e) => e.confidence !== "high");
      const unresolved = found.filter((e) => e.category === "unknown");

      if (unresolved.length) {
        unknown.push(`${id} — unresolved call${unresolved.length > 1 ? "s" : ""} ${unresolved.map((e) => `\`${e.primitive}\``).join(", ")}; inspect before calling this function pure`);
      }
      if (concrete.length === 0) continue;

      effectFiles.add(file);
      const own = cap(direct.map((e) => e.primitive), 3);
      const via = cap(inherited.map((e) => e.primitive), 3);
      const ownList = `${own.shown.join(", ")}${own.rest ? ` (+${own.rest} more)` : ""}`;
      const viaList = `${via.shown.join(", ")}${via.rest ? ` (+${via.rest} more)` : ""}`;

      if (direct.length === 0) {
        edges.push(`${id} currently uses ${labelOf(inherited)} effects via ${viaList}; pass the result in instead of calling`);
        continue;
      }
      const also = inherited.length ? `; also inherits ${labelOf(inherited)} via ${viaList}` : "";
      edges.push(`${id} — reaches ${labelOf(direct)} through ${ownList}${also}`);

      // Only a function that reads the clock or randomness itself can take it as a value.
      const value = direct.map((e) => e.category).filter((c) => c === "clock" || c === "random").map(injectable)[0];
      if (value) {
        // Passing the value in only makes it pure if nothing else is left over.
        const becomesPure = direct.every((e) => injectable(e.category) === value) && !inherited.length && !unresolved.length;
        core.push(`${id} (${labelOf(direct)} — pass \`${value}\` in${becomesPure ? " to make it pure" : ""})`);
        if (becomesPure) injectCandidates.push({ id, value });
      }
    }
  }
  return { core, edges, unknown, effectFiles: [...effectFiles], injectCandidates, empty, undetermined };
};

/** Per-file design notes: which functions are effectful, which can be made pure. */
export const designNotesFor = (files: ReadonlyArray<FileEdges>): string => {
  const c = classify(files);
  const lines: string[] = ["Design notes:"];
  for (const file of c.empty) {
    lines.push(`${file}: no effects detected; candidate pure/core module. Keep it effect-free; pass values in.`);
  }
  for (const file of c.undetermined) {
    lines.push(`${file}: purity unknown; no recognized effects, but some calls are unresolved.`);
  }
  if (c.core.length) {
    const { shown, rest } = cap(c.core, 6);
    lines.push("Pure/core candidates (inject values, not calls):", ...shown.map((l) => `  ${l}`));
    if (rest) lines.push(`  ... ${rest} more functions could take values in`);
  } else if (!c.empty.length && !c.unknown.length) {
    lines.push("No effect-free functions found: add pure helpers here rather than effects.");
  }
  if (c.edges.length) {
    const { shown, rest } = cap(c.edges, 8);
    lines.push("Existing effect edges:", ...shown.map((l) => `  ${l}`));
    if (rest) lines.push(`  ... ${rest} more effectful functions`);
  }
  if (c.unknown.length) {
    const { shown, rest } = cap(c.unknown, 4);
    lines.push("Unresolved (not proof of purity):", ...shown.map((l) => `  ${l}`));
    if (rest) lines.push(`  ... ${rest} more functions with unresolved calls`);
  }
  lines.push("Missing edges does not prove purity; inspect unresolved calls and injected dependencies.");
  return lines.join("\n");
};

/**
 * The full footer appended to find_edges results: per-file summary lines plus
 * the design notes and an explicit next step. `lookup` returns `undefined` for
 * paths the index could not read.
 */
export const designNotes = (
  paths: ReadonlyArray<string>,
  lookup: (file: string) => ReadonlyArray<Edge> | undefined,
): string => {
  const files: FileEdges[] = [];
  const missing: string[] = [];
  for (const file of paths) {
    const edges = lookup(file);
    if (!edges) missing.push(file);
    else files.push({ file, edges });
  }
  const c = classify(files);
  const lines: string[] = ["Design notes:"];
  for (const file of missing) lines.push(`${file}: not indexed (unreadable, ignored, or not a source file).`);
  for (const file of c.effectFiles) {
    const cats = [...new Set((files.find((f) => f.file === file)?.edges ?? []).filter((e) => e.category !== "unknown").map((e) => e.category))];
    const fns = [...new Set((files.find((f) => f.file === file)?.edges ?? []).filter((e) => e.category !== "unknown").map((e) => `${file}#${e.fn}`))];
    const { shown, rest } = cap(fns, 4);
    lines.push(`${file} [${cats.join("/")}]: ${shown.join(", ")}${rest ? ` (+${rest} more)` : ""}`);
  }
  if (!files.length && !missing.length) lines.push("No files analyzed.");
  const body = designNotesFor(files).split("\n").slice(1);
  lines.push(...body);
  lines.push(nextStepAdvice(c.injectCandidates, c.effectFiles));
  return lines.join("\n");
};

/** One-line next step that names the files/functions to keep pure/effectful. */
const nextStepAdvice = (  candidates: ReadonlyArray<{ id: string; value: string }>,
  effectFiles: ReadonlyArray<string>,
): string => {
  const parts: string[] = [];
  if (effectFiles.length) {
    const { shown, rest } = cap(effectFiles, 4);
    parts.push(`keep new effects in ${shown.join(", ")}${rest ? ` (+${rest} more)` : ""}`);
  }
  if (candidates.length) {
    const { shown, rest } = cap(candidates, 4);
    const clauses = shown.map((c) => `${c.id} pure by passing \`${c.value}\` in`);
    parts.push(`keep ${clauses.join("; ")}${rest ? `; ${rest} more candidates` : ""}`);
  }
  if (!parts.length) return "Next: keep new effects out of pure modules; pass values in rather than calling out.";
  return `Next: ${parts.join("; ")}.`;
};

/** Pointer used when post-edit enforcement detects a newly added effect. */
export const mutationAdvice = (files: ReadonlyArray<string>): string => {
  const { shown, rest } = cap(files, 5);
  return `Design: run find_edges on ${shown.join(", ")}${rest ? ` (+${rest} more files)` : ""} to pick the owning module, then move each effect to a shell module and pass values in.`;
};

/**
 * Whether a user prompt looks like TS/JS implementation work. Heuristic, not
 * semantic: a change verb plus a code signal, and neither an explanation-only
 * question nor a diagram/export request. Pure and cheap so it can run on every
 * before_agent_start without adding latency or tokens to non-code prompts.
 */
export const implementationPromptNudge = (prompt: string): string | undefined => {
  const lower = prompt.toLowerCase();
  const explanationOnly = /^\s*(why|how|what|explain|show|describe|when|where|does|is it|should i|can you explain)\b/;
  const diagramRequest = /\b(export_graph|diagram|mermaid|flowchart|graph)\b/;
  const changeVerb = /\b(implement|add|create|build|refactor|fix|rewrite|update|change|remove|move|split|extract|introduce|migrate)\b/;
  const codeSignal = /\b(typescript|javascript|\.tsx?|\.jsx?|packages\/|src\/|\bparser\b|\bserver\b|\bclient\b|\broute\b|\bmiddleware\b|\bservice\b|\bcache\b|\bretry\b|\btoken\b|\bhook\b|\bcomponent\b|\bfunction\b|\bmodule\b|\bendpoint\b|\bclass\b|\bpackage\b|\bapi\b|\butil\w*\b)/;
  if (explanationOnly.test(lower) || diagramRequest.test(lower)) return undefined;
  if (!changeVerb.test(lower) || !codeSignal.test(lower)) return undefined;
  return [
    "pi-edges: run find_edges on only the target files before designing the change, not the whole repository.",
    "Keep analysis narrow rather than repository-wide; use single-function traces only for a named seam.",
    "Place new effects at existing edges and keep effect-free functions pure.",
  ].join(" ");
};
