// Pure: join per-file facts into one graph and run taint over all of it.
import type { Edge, Facts } from "./core.js";
import { type Call, taint } from "./graph.js";
import { candidates, findPackage, type Package } from "./workspace.js";

export type Project = ReadonlyMap<string, Facts>;
export type Join = (fromFile: string, specifier: string) => string;

const SUFFIXES = ["", ".ts", ".tsx", ".mts", ".js", ".jsx", ".mjs", "/index.ts", "/index.tsx", "/index.js"];

const resolveFile = (target: string, project: Project): string | undefined => {
  // NodeNext code imports "./x.js" for a file that is x.ts on disk.
  const stems = [target, target.replace(/\.([cm]?)js(x?)$/, ".$1ts$2")];
  return stems.flatMap((stem) => SUFFIXES.map((s) => stem + s)).find((file) => project.has(file));
};

// Follow re-exports to the file that defines `name`. `seen` stops cycles.
type Resolve = (from: string, specifier: string) => string | undefined;

const findExport = (
  project: Project,
  resolve: Resolve,
  file: string,
  name: string,
  seen: Set<string> = new Set(),
): { file: string; fn: string } | undefined => {
  if (seen.has(`${file}#${name}`)) return undefined;
  seen.add(`${file}#${name}`);
  const exports = project.get(file)!.exports;
  const follow = (specifier: string, next: string) => {
    const target = resolve(file, specifier);
    return target ? findExport(project, resolve, target, next, seen) : undefined;
  };
  const own = exports.find((e) => e.name === name);
  if (own) return own.specifier === undefined ? { file, fn: own.fn } : follow(own.specifier, own.fn);
  for (const star of exports.filter((e) => e.name === "*")) {
    const found = follow(star.specifier!, name);
    if (found) return found;
  }
  return undefined;
};

// The file a specifier points at, for relative paths and workspace packages.
const resolveModule = (project: Project, packages: ReadonlyArray<Package>, join: Join, from: string, specifier: string) => {
  if (specifier.startsWith(".")) return resolveFile(join(from, specifier), project);
  const found = findPackage(packages, specifier);
  if (!found) return undefined;
  for (const candidate of candidates(found.pkg, found.subpath)) {
    const file = resolveFile(join(found.pkg.manifest, candidate), project);
    if (file) return file;
  }
  return undefined;
};

export const unresolved = (from: string, name: string, line: number): Edge => ({
  fn: from, primitive: `${name}()`, category: "unknown", confidence: "low", line,
});

export interface LinkedProject {
  edges: ReadonlyMap<string, ReadonlyArray<Edge>>;
  calls: ReadonlyArray<Call>;
}

export const linkDetailed = (
  project: Project,
  join: Join,
  packages: ReadonlyArray<Package> = [],
): LinkedProject => {
  const resolve: Resolve = (from, specifier) => resolveModule(project, packages, join, from, specifier);
  const id = (file: string, fn: string) => `${file}#${fn}`;
  const edges: Edge[] = [];
  const calls: Call[] = [];
  for (const [file, facts] of project) {
    edges.push(...facts.edges.map((e) => ({ ...e, fn: id(file, e.fn) })));
    calls.push(...facts.calls.map((c) => ({ from: id(file, c.from), to: id(file, c.to), line: c.line })));
    for (const { from, local, line } of facts.pending) {
      const imported = facts.imports.find((i) => i.local === local)!;
      const target = resolve(file, imported.specifier);
      const found = target && findExport(project, resolve, target, imported.name);
      if (found) calls.push({ from: id(file, from), to: id(found.file, found.fn), line });
      else edges.push(unresolved(id(file, from), local, line));
    }
  }
  const result = new Map<string, Edge[]>([...project.keys()].map((file) => [file, []]));
  for (const edge of [...edges, ...taint(edges, calls)]) {
    const [file, fn] = edge.fn.split("#") as [string, string];
    // Show a callee from the same file by name, from another file as path#name.
    const primitive = edge.primitive.replace(`${file}#`, "");
    result.get(file)!.push({ ...edge, fn, primitive });
  }
  return { edges: result, calls };
};

export const link = (
  project: Project,
  join: Join,
  packages: ReadonlyArray<Package> = [],
): ReadonlyMap<string, ReadonlyArray<Edge>> => linkDetailed(project, join, packages).edges;
