import { inheritable } from "./core.js";
// Pure: join per-file facts into one graph and run taint over all of it.
import type { Facts } from "./core.js";
import { functionId, type Edge, type FunctionId, unresolved } from "../effects/edge.js";
import { importedNameOf, type Export } from "../modules/modules.js";
import { type Call, taint } from "../graph/graph.js";
import { candidates, findPackage, type Package } from "../project/workspace.js";

export type Project = ReadonlyMap<string, Facts>;
export type Join = (fromFile: string, specifier: string) => string;

const SUFFIXES = ["", ".ts", ".tsx", ".mts", ".js", ".jsx", ".mjs", "/index.ts", "/index.tsx", "/index.js"];

const resolveFile = (target: string, project: Project): string | undefined => {
  const stems = [target, target.replace(/\.([cm]?)js(x?)$/, ".$1ts$2")];
  return stems.flatMap((stem) => SUFFIXES.map((suffix) => stem + suffix)).find((file) => project.has(file));
};

type Resolve = (from: string, specifier: string) => string | undefined;
type ResolvedExport = Readonly<{ _tag: "Resolved"; file: string; fn: string }>;
type ExportResolution =
  | ResolvedExport
  | Readonly<{ _tag: "MissingExport" }>
  | Readonly<{ _tag: "AmbiguousExport"; candidates: ReadonlyArray<ResolvedExport> }>
  | Readonly<{ _tag: "CyclicExport" }>;

const missingExport: ExportResolution = { _tag: "MissingExport" };

export type ImportResolution =
  | Readonly<{ _tag: "Resolved"; from: FunctionId; local: string; callee: string; exported: string; specifier: string; line: number; target: FunctionId }>
  | Readonly<{ _tag: "MissingModule"; from: FunctionId; local: string; callee: string; exported: string; specifier: string; line: number }>
  | Readonly<{ _tag: "MissingExport"; from: FunctionId; local: string; callee: string; exported: string; specifier: string; line: number }>
  | Readonly<{ _tag: "AmbiguousExport"; from: FunctionId; local: string; callee: string; exported: string; specifier: string; line: number; candidates: ReadonlyArray<FunctionId> }>
  | Readonly<{ _tag: "CyclicExport"; from: FunctionId; local: string; callee: string; exported: string; specifier: string; line: number }>;

const unique = (matches: ReadonlyArray<ResolvedExport>): ResolvedExport[] =>
  [...new Map(matches.map((match) => [JSON.stringify([match.file, match.fn]), match])).values()];

/** Resolve an export without conflating absence, ambiguity, and a re-export cycle. */
const findExport = (
  project: Project,
  resolve: Resolve,
  file: string,
  name: string,
  seen: ReadonlySet<string> = new Set(),
): ExportResolution => {
  const key = JSON.stringify([file, name]);
  if (seen.has(key)) return { _tag: "CyclicExport" };
  const nextSeen = new Set(seen).add(key);
  const exports = project.get(file)?.exports ?? [];
  const explicit = exports.filter((entry) =>
    entry._tag !== "StarExport" && entry.name === name,
  );

  if (explicit.length > 1) return { _tag: "AmbiguousExport", candidates: [] };
  const selected = explicit[0];
  if (selected?._tag === "LocalExport" || selected?._tag === "DefaultExport") return { _tag: "Resolved", file, fn: selected.fn };
  if (selected?._tag === "ReExport") {
    const target = resolve(file, selected.specifier);
    return target ? findExport(project, resolve, target, importedNameOf(selected.imported), nextSeen) : missingExport;
  }

  const starResults = exports.flatMap((entry: Export) => {
    if (entry._tag !== "StarExport") return [];
    const target = resolve(file, entry.specifier);
    return target ? [findExport(project, resolve, target, name, nextSeen)] : [];
  });
  const matches = unique(starResults.flatMap((result) =>
    result._tag === "Resolved" ? [result] :
    result._tag === "AmbiguousExport" ? result.candidates : [],
  ));
  const hasAmbiguous = starResults.some((result) => result._tag === "AmbiguousExport");
  if (hasAmbiguous || matches.length > 1) return { _tag: "AmbiguousExport", candidates: matches };
  // A cyclic star branch may hide another binding with the same export name.
  // Do not accept one visible match as unique while another branch is unresolved.
  if (starResults.some((result) => result._tag === "CyclicExport")) return { _tag: "CyclicExport" };
  if (matches.length === 1) return matches[0]!;
  return starResults.some((result) => result._tag === "CyclicExport")
    ? { _tag: "CyclicExport" }
    : missingExport;
};

// The file a specifier points at, for relative paths and workspace packages.
const resolveModule = (
  project: Project,
  packages: ReadonlyArray<Package>,
  join: Join,
  from: string,
  specifier: string,
): string | undefined => {
  if (specifier.startsWith(".")) return resolveFile(join(from, specifier), project);
  const found = findPackage(packages, specifier);
  if (!found) return undefined;
  for (const candidate of candidates(found.pkg, found.subpath)) {
    const file = resolveFile(join(found.pkg.manifest, candidate), project);
    if (file) return file;
  }
  return undefined;
};

export interface LinkedProject {
  readonly edges: ReadonlyMap<string, ReadonlyArray<Edge>>;
  readonly functions: ReadonlyArray<FunctionId>;
  readonly calls: ReadonlyArray<Call>;
  readonly importResolutions: ReadonlyArray<ImportResolution>;
}

export const linkDetailed = (
  project: Project,
  join: Join,
  packages: ReadonlyArray<Package> = [],
): LinkedProject => {
  const resolve: Resolve = (from, specifier) => resolveModule(project, packages, join, from, specifier);
  const id = (file: string, fn: string): FunctionId => functionId(file, fn);
  const result = new Map<string, Edge[]>([...project.keys()].map((file) => [file, []]));
  const calls: Call[] = [];
  const importResolutions: ImportResolution[] = [];
  const knownFunctions = (file: string) => {
    const names = new Set((project.get(file)?.calls ?? []).map((call) => call.to));
    for (const edge of project.get(file)?.edges ?? []) names.add(edge.fn);
    return names;
  };

  for (const [file, facts] of project) {
    const own = result.get(file)!;
    own.push(...facts.edges);
    calls.push(...facts.calls.map((call) => ({
      from: id(file, call.from),
      to: id(file, call.to),
      line: call.line,
    })));

    for (const pending of facts.pending) {
      const imported = facts.imports.find((item) => item.local === pending.local);
      const from = id(file, pending.from);
      const specifier = imported?.specifier ?? "";
      const target = imported ? resolve(file, imported.specifier) : undefined;
      const callee = pending.member ?? pending.local;
      const exported = imported?._tag === "NamedImport" ? imported.imported
        : imported?._tag === "DefaultImport" ? "default" : pending.member ?? pending.local;
      const resolution: ExportResolution = target && imported
        ? findExport(project, resolve, target, exported)
        : missingExport;

      if (resolution._tag === "Resolved" && imported) {
        const constructor = `${resolution.fn}.constructor`;
        const fn = pending.construction && knownFunctions(resolution.file).has(constructor)
          ? constructor
          : resolution.fn;
        const to = id(resolution.file, fn);
        calls.push({ from, to, line: pending.line });
        importResolutions.push({ _tag: "Resolved", from, local: pending.local, callee, exported, specifier, line: pending.line, target: to });
      } else {
        own.push(unresolved(pending.from, pending.member ?? pending.local, pending.line));
        if (!imported || !target) {
          importResolutions.push({ _tag: "MissingModule", from, local: pending.local, callee, exported, specifier, line: pending.line });
        } else if (resolution._tag === "AmbiguousExport") {
          importResolutions.push({
            _tag: "AmbiguousExport", from, local: pending.local, callee, exported, specifier, line: pending.line,
            candidates: resolution.candidates.map((candidate) => id(candidate.file, candidate.fn)),
          });
        } else if (resolution._tag === "CyclicExport") {
          importResolutions.push({ _tag: "CyclicExport", from, local: pending.local, callee, exported, specifier, line: pending.line });
        } else {
          importResolutions.push({ _tag: "MissingExport", from, local: pending.local, callee, exported, specifier, line: pending.line });
        }
      }
    }
  }

  const known = [...result].flatMap(([file, edges]) =>
    edges.filter(inheritable).map((edge) => ({ at: id(file, edge.fn), category: edge.category })),
  );
  for (const { file, edge } of taint(known, calls)) result.get(file)?.push(edge);
  const functions = [...project].flatMap(([file, facts]) =>
    facts.functions.map((fn) => id(file, fn)),
  );
  return { edges: result, functions, calls, importResolutions };
};

export const link = (
  project: Project,
  join: Join,
  packages: ReadonlyArray<Package> = [],
): ReadonlyMap<string, ReadonlyArray<Edge>> => linkDetailed(project, join, packages).edges;
