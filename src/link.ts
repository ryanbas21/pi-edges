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
  const exports = project.get(file)?.exports ?? [];
  const follow = (specifier: string, next: string) => {
    const target = resolve(file, specifier);
    return target ? findExport(project, resolve, target, next, seen) : undefined;
  };
  const own = exports.find((e) => e.name === name);
  if (own) return own.specifier === undefined ? { file, fn: own.fn } : follow(own.specifier, own.fn);
  for (const star of exports) {
    if (star.name !== "*" || !star.specifier) continue;
    const found = follow(star.specifier, name);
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
  const knownFunctions = (file: string) => {
    const names = new Set((project.get(file)?.calls ?? []).map((call) => call.to));
    for (const edge of project.get(file)?.edges ?? []) names.add(edge.fn);
    return names;
  };
  for (const [file, facts] of project) {
    edges.push(...facts.edges.map((e) => ({ ...e, fn: id(file, e.fn) })));
    calls.push(...facts.calls.map((c) => ({ from: id(file, c.from), to: id(file, c.to), line: c.line })));
    for (const { from, local, line, construction } of facts.pending) {
      const specifier = facts.imports.find((i) => i.local === local)?.specifier;
      const target = specifier ? resolve(file, specifier) : undefined;
      const importedName = facts.imports.find((i) => i.local === local)?.name;
      const found = target && importedName ? findExport(project, resolve, target, importedName) : undefined;
      if (found) {
        // `new f()` runs `f.constructor` if there is one. Exported classes already
        // point at theirs; anything else constructed is just called.
        const constructor = `${found.fn}.constructor`;
        const fn = construction && knownFunctions(found.file).has(constructor) ? constructor : found.fn;
        calls.push({ from: id(file, from), to: id(found.file, fn), line });
      } else edges.push(unresolved(id(file, from), local, line));
    }
  }
  const result = new Map<string, Edge[]>([...project.keys()].map((file) => [file, []]));
  for (const edge of [...edges, ...taint(edges, calls)]) {
    const separator = edge.fn.indexOf("#");
    const file = separator >= 0 ? edge.fn.slice(0, separator) : edge.fn;
    const fn = separator >= 0 ? edge.fn.slice(separator + 1) : edge.fn;
    // Show a callee from the same file by name, from another file as path#name.
    const primitive = edge.primitive.replace(`${file}#`, "");
    const found = result.get(file) ?? [];
    found.push({ ...edge, fn, primitive });
    result.set(file, found);
  }
  return { edges: result, calls };
};

export const link = (
  project: Project,
  join: Join,
  packages: ReadonlyArray<Package> = [],
): ReadonlyMap<string, ReadonlyArray<Edge>> => linkDetailed(project, join, packages).edges;
