import { impactAnalysis } from "./impact.js";
import type { LinkedProject } from "./link.js";
import type { Direct, EffectCategory, Edge } from "../effects/edge.js";

const effectName: Readonly<Record<EffectCategory, string>> = {
  network: "network requests",
  fs: "filesystem",
  process: "process environment",
  clock: "system clock",
  random: "randomness",
  timer: "timers",
  storage: "storage",
  dom: "browser APIs",
  console: "logging",
  run: "Effect runtime",
  mutation: "shared mutable state",
};

const recommendation: Readonly<Record<EffectCategory, (fn: string) => string>> = {
  clock: (fn) => `Pass the current timestamp (\`now\`) as an argument. Preserve ${fn} as a pure function.`,
  random: (fn) => `Generate the ID outside ${fn} and pass it in as an argument. Preserve deterministic logic inside the function.`,
  network: (fn) => `Perform the request in an outer layer and pass the response (or required data) into ${fn}.`,
  fs: (fn) => `Read the required data in an outer layer and pass it into ${fn}; keep filesystem access at the boundary.`,
  process: (fn) => `Read process configuration in an outer layer and pass the required values into ${fn}.`,
  storage: (fn) => `Keep storage access in an outer layer and pass the loaded value or a narrow capability into ${fn}.`,
  timer: (fn) => `Keep scheduling in an outer layer and pass the resulting value or callback into ${fn}.`,
  dom: (fn) => `Read browser state in an outer layer and pass the required values into ${fn}.`,
  console: (fn) => `Move logging to the imperative shell; keep ${fn} focused on returning a result.`,
  run: (fn) => `Keep Effect execution at the application boundary and pass the resulting value into ${fn}.`,
  mutation: (fn) => `Move the state update to its owning boundary and pass an immutable value or explicit update capability into ${fn}.`,
};

const describeAfter = (category: EffectCategory): string => `Depends on ${effectName[category]}`;

const directEdges = (edges: ReadonlyArray<Edge>, fn: string): ReadonlyArray<Direct> =>
  edges.filter((edge): edge is Direct => edge._tag === "Direct" && edge.fn === fn);

const sameEffect = (left: Direct, right: Direct): boolean =>
  left.category === right.category && left.primitive === right.primitive;

const confidenceFor = (beforeExists: boolean, previous: ReadonlyArray<Edge>): "High" | "Medium" | "Low" => {
  if (!beforeExists) return "Low";
  if (previous.some((edge) => edge.category === "unknown")) return "Medium";
  return "High";
};

/**
 * Report newly introduced direct effects at their owning function, with
 * resolved caller impact. Inherited effects are represented by the caller
 * count rather than duplicated as separate regressions at every call site.
 */
export const architecturalChangeReport = (
  before: LinkedProject,
  after: LinkedProject,
  relative: (file: string) => string = (file) => file,
): string | undefined => {
  const reports: string[] = [];
  for (const [file, edges] of after.edges) {
    const previous = before.edges.get(file) ?? [];
    const oldFunctions = new Set(before.functions
      .filter((item) => item.file === file)
      .map((item) => item.fn));
    const changedFunctions = [...new Set(edges
      .filter((edge): edge is Direct => edge._tag === "Direct")
      .filter((edge) => !directEdges(previous, edge.fn).some((old) => sameEffect(old, edge)))
      .map((edge) => edge.fn))].sort();

    for (const fn of changedFunctions) {
      const added = directEdges(edges, fn).filter((edge) =>
        !directEdges(previous, fn).some((old) => sameEffect(old, edge)),
      );
      if (added.length === 0) continue;
      const previousFunctionEdges = previous.filter((edge) => edge.fn === fn);
      const hadKnownEffects = previousFunctionEdges.some((edge) => edge.category !== "unknown");
      const hadUnknown = previousFunctionEdges.some((edge) => edge.category === "unknown");
      const existed = oldFunctions.has(fn);
      const beforeLabel = !existed ? "New function"
        : hadKnownEffects ? "Already effectful"
        : hadUnknown ? "Unresolved dependencies"
        : "Pure function";
      const callers = impactAnalysis(after, file, fn).callers;
      const directCallers = callers.filter((caller) => caller.depth === 1).length;
      const transitiveCallers = callers.filter((caller) => caller.depth > 1).length;
      const impact = callers.length === 0 ? "0 resolved callers"
        : `${callers.length} resolved callers (${directCallers} direct, ${transitiveCallers} transitive)`;
      const confidence = confidenceFor(existed, previousFunctionEdges);
      const blocks = added.map((edge) => [
        "ARCHITECTURAL CHANGE DETECTED",
        "",
        `Function: ${relative(file)}#${fn}`,
        "",
        "Before:",
        `  ${beforeLabel}`,
        "",
        "After:",
        `  ${describeAfter(edge.category)}`,
        "",
        "Effect:",
        `  ${edge.primitive} (${edge.category})`,
        "",
        "Impact:",
        `  ${impact}`,
        "",
        "Recommendation:",
        `  ${recommendation[edge.category](fn)}`,
        "",
        "Confidence:",
        `  ${confidence}`,
      ].join("\\n"));
      reports.push(...blocks);
    }
  }
  return reports.length ? reports.join("\\n\\n") : undefined;
};
