// Pure: infer a starting .pi/edges.json from the project's own sources.
// Inferred rules are candidates for review, never a baseline and never a verdict.
import { Effect, FileSystem, Path } from "effect";
import type { EffectCategory } from "./edge.js";

export interface InferredEffect {
  readonly module: string;
  readonly imports?: undefined;
  readonly category: EffectCategory;
}

export interface InferredBoundary {
  readonly name: string;
  readonly include: ReadonlyArray<string>;
  readonly forbid: ReadonlyArray<EffectCategory>;
  readonly message: string;
}

export interface InferredConfig {
  readonly enabled: boolean;
  readonly effects: ReadonlyArray<InferredEffect>;
  readonly boundaries: ReadonlyArray<InferredBoundary>;
  readonly suppressions: ReadonlyArray<never>;
}

// Suffix -> the contract a file with that name usually has. Each rule names the
// owning module a future violation should move to.
const CONVENTIONS = [
  {
    suffix: "utilities",
    name: "utilities-pure",
    forbid: ["network", "fs", "storage", "dom", "process", "console"],
    contract: "pure; move I/O and logging to a *.effects.ts module and pass the values in",
  },
  {
    suffix: "interfaces",
    name: "interfaces-type-only",
    forbid: ["network", "fs", "storage", "dom", "process", "clock", "random", "timer", "console"],
    contract: "type-only; implement behaviour in the module that owns it",
  },
  {
    suffix: "store",
    name: "stores-own-state-not-io",
    forbid: ["network", "fs"],
    contract: "own state, not I/O; move requests and file access to a *.effects.ts module",
  },
  {
    suffix: "config",
    name: "config-parse-only",
    forbid: ["network", "storage", "dom"],
    contract: "parse configuration only; fetch remote or stored values in a *.effects.ts module",
  },
] as const;

// A detected wrapper is registered by its own path so every importer of it is
// recognized as effectful without hand-writing the registry.
const I_O_PRIMITIVES: ReadonlyArray<readonly [RegExp, EffectCategory]> = [
  [/\bfetch\s*\(/, "network"],
  [/\bXMLHttpRequest\b|\bWebSocket\b/, "network"],
  [/\breadFile|\bwriteFile|\bexistsSync\b|\bcreateReadStream\b/, "fs"],
  [/\blocalStorage\b|\bsessionStorage\b|\bindexedDB\b/, "storage"],
  [/\bchild_process\b|\bexecSync\b|\bspawnSync\b/, "process"],
];

const stripped = (file: string) => file.replace(/\.[cm]?[jt]sx?$/, "");

/**
 * Infer boundary rules from filename conventions and registry entries from the
 * project's own I/O wrappers.
 *
 * Returns only conventions actually present in the sources, plus one registry
 * entry per source file that directly touches a recognized I/O primitive. The
 * result contains no baseline and no suppressions: a first check should expose
 * what is there so a human decides between an exception and a cleanup.
 *
 * @param {Readonly<Record<string, string>>} sources - Project-relative source path to file text.
 * @returns {InferredConfig} The candidate project configuration.
 * @example
 * inferConfig({ "src/get.effects.ts": "export const get = () => fetch('/x')" })
 * // { enabled: true, effects: [{ module: "src/get.effects.ts", category: "network" }], ... }
 * @category Init
 * @since 0.5.0
 */
export const inferConfig = (sources: Readonly<Record<string, string>>): InferredConfig => {
  const names = Object.keys(sources);
  const boundaries = CONVENTIONS.flatMap((convention) =>
    names.some((file) => stripped(file).endsWith(`.${convention.suffix}`))
      ? [{
          name: convention.name,
          include: [`**/*.${convention.suffix}.ts`, `**/*.${convention.suffix}.tsx`, `**/*.${convention.suffix}.js`, `**/*.${convention.suffix}.jsx`],
          forbid: [...convention.forbid],
          message: `${convention.suffix} modules ${convention.contract}`,
        }]
      : []
  );
  const effects = names.flatMap((file): InferredEffect[] => {
    const source = sources[file]!;
    const found = I_O_PRIMITIVES.filter(([pattern]) => pattern.test(source)).map(([, category]) => category);
    // Filename documents intent; otherwise the first detected primitive wins.
    const shell = stripped(file).match(/\.(effects|https?|storage)$/);
    const named = shell?.[1] === "storage" ? "storage" : shell?.[1] === "effects" ? undefined : "network";
    const category = found[0] ?? (shell ? named : undefined);
    return category ? [{ module: file, category }] : [];
  });
  return { enabled: true, effects: effects.toSorted((a, b) => a.module.localeCompare(b.module)), boundaries, suppressions: [] };
};

/**
 * Render the human-readable review of a generated configuration.
 *
 * @param {InferredConfig} config - The configuration produced by inferConfig.
 * @returns {string} A summary of the inferred conventions, with no baseline claim.
 * @example
 * renderInitSummary(inferConfig({}))
 * @category Init
 * @since 0.5.0
 */
export const renderInitSummary = (config: InferredConfig): string =>
  [
    "Wrote .pi/edges.json. Review these inferred conventions before enforcement:",
    "",
    "Boundary rules:",
    ...(config.boundaries.length
      ? config.boundaries.map((rule) => `  ${rule.name}: ${rule.include.join(", ")} forbids ${rule.forbid.join(", ")}\n    ${rule.message}`)
      : ["  none inferred (no recognized filename conventions)"]),
    "",
    "Effect registry (your I/O wrappers, so their importers are recognized):",
    ...(config.effects.length ? config.effects.map((e) => `  ${e.module} -> ${e.category}`) : ["  none detected"]),
    "",
    "No baseline was written and nothing was suppressed. Run `pi-edges check` (or /edges check)",
    "to list what is already there, then decide exception vs cleanup yourself.",
    "If build output sits next to source, add it to .gitignore (e.g. lib/**/*.js, lib/**/*.js.map)",
    "so compiled emit does not drown the edge counts.",
  ].join("\n");

/**
 * Write the inferred configuration to `.pi/edges.json` and return the review summary.
 *
 * @param {string} cwd - The project root.
 * @param {InferredConfig} config - The candidate configuration.
 * @returns {Effect.Effect<string, import("effect").PlatformError.PlatformError, FileSystem.FileSystem | Path.Path>} The summary for the user to review.
 * @category Init
 * @since 0.5.0
 */
export const writeInferredConfig = (cwd: string, config: InferredConfig) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = path.join(cwd, ".pi");
    if (!(yield* fs.exists(directory))) yield* fs.makeDirectory(directory);
    yield* fs.writeFileString(path.join(directory, "edges.json"), `${JSON.stringify(config, null, 2)}\n`);
    return renderInitSummary(config);
  });
