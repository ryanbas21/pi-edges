// Advisory output: what the analyzer recognized, with no boundary verdict.
import { type Edge, toFinding } from "../effects/edge.js";

/**
 * Format recognized effects without a boundary verdict.
 *
 * Used when the user declines configuration: the report shows what was found
 * and explicitly does not claim the project is clean.
 *
 * @param {ReadonlyMap<string, ReadonlyArray<import("./edge.js").Edge>>} graph - Linked effect edges per file.
 * @param {(file: string) => string} relativePath - Renders a path relative to the project root.
 * @returns {string} The advisory report.
 * @category Onboarding
 * @since 0.5.0
 */
export const formatAdvisoryEffects = (
  graph: ReadonlyMap<string, ReadonlyArray<Edge>>,
  relativePath: (file: string) => string,
): string => {
  const lines = [...graph].flatMap(([file, edges]) =>
    edges
      .filter((edge) => edge.category !== "unknown")
      .map((edge) => {
        const found = toFinding(edge, file, relativePath);
        return `  ${relativePath(file)}:${found.line} ${found.fn} -> ${found.primitive} [${found.category}/${found.confidence}]`;
      }),
  );
  const count = lines.length;
  return [
    "Advisory mode (no boundary rules configured): recognized effects, no verdict — this is not a clean pass.",
    ...lines.slice(0, 60),
    ...(lines.length > 60 ? [`  ... and ${lines.length - 60} more`] : []),
    `${count} recognized effect site(s). Run \`/edges init\` to generate boundary rules, or write .pi/edges.json.`,
  ].join("\n");
};
