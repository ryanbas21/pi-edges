import { Predicate } from "effect";

export interface Package {
  name: string;
  manifest: string; // path to its package.json
  exports?: unknown;
  source?: string;
  types?: string;
  module?: string;
  main?: string;
}

// Every file path mentioned by one `exports` entry, across all conditions.
const strings = (entry: unknown): string[] => {
  if (Predicate.isString(entry)) return [entry];
  return Predicate.isObjectOrArray(entry) ? Object.values(entry).flatMap(strings) : [];
};

// Targets of a wildcard key such as "./features/*", if `subpath` matches it.
const expand = (key: string, entry: unknown, subpath: string): string[] => {
  const [before, after] = key.split("*") as [string, string?];
  if (after === undefined || !subpath.startsWith(before) || !subpath.endsWith(after)) return [];
  const match = subpath.slice(before.length, subpath.length - after.length);
  return strings(entry).map((target) => target.replaceAll("*", match));
};

// `exports` is either a map keyed by subpath, or shorthand for the "." entry.
const isSubpathMap = (exports: unknown): exports is Record<string, unknown> =>
  Predicate.isObjectOrArray(exports) && Object.keys(exports).some((key) => key.startsWith("."));

const exported = (exports: unknown, subpath: string): string[] => {
  if (!isSubpathMap(exports)) return subpath === "." ? strings(exports) : [];
  if (subpath in exports) return strings(exports[subpath]);
  return Object.entries(exports).flatMap(([key, entry]) => expand(key, entry, subpath));
};

// A build output usually has its source under src/.
const sources = (target: string): string[] => {
  const relative = target.startsWith("./") ? target : `./${target}`;
  const stem = relative.replace(/(\.d)?\.[cm]?[tj]sx?$/, "");
  const inSrc = stem.replace(/^\.\/(dist|lib|build|out)(\/(esm|cjs|types|src))?\//, "./src/");
  return [relative, stem, inSrc];
};

// Candidate paths relative to the manifest, best first.
export const candidates = (pkg: Package, subpath: string): string[] => {
  const main = subpath === "." ? [pkg.source, pkg.types, pkg.module, pkg.main].filter(Predicate.isNotUndefined) : [];
  const rest = subpath === "." ? "index" : subpath.slice(2);
  const declared = [...exported(pkg.exports, subpath), ...main].flatMap(sources);
  return [...declared, `./src/${rest}`, `./${rest}`];
};

export const findPackage = (packages: ReadonlyArray<Package>, specifier: string) => {
  const parts = specifier.split("/");
  const length = specifier.startsWith("@") ? 2 : 1;
  const pkg = packages.find((p) => p.name === parts.slice(0, length).join("/"));
  return pkg && { pkg, subpath: [".", ...parts.slice(length)].join("/") };
};
