// Pure: where could a bare specifier like "@scope/pkg/sub" live in this repo?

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
const strings = (entry: unknown): string[] =>
  typeof entry === "string" ? [entry] : entry && typeof entry === "object" ? Object.values(entry).flatMap(strings) : [];

const exported = (exports: unknown, subpath: string): string[] => {
  if (!exports || typeof exports !== "object" || !Object.keys(exports).some((k) => k.startsWith("."))) {
    return subpath === "." ? strings(exports) : [];
  }
  const map = exports as Record<string, unknown>;
  if (subpath in map) return strings(map[subpath]);
  return Object.entries(map).flatMap(([key, entry]) => {
    const [before, after] = key.split("*") as [string, string?];
    if (after === undefined || !subpath.startsWith(before) || !subpath.endsWith(after)) return [];
    const match = subpath.slice(before.length, subpath.length - after.length);
    return strings(entry).map((target) => target.replaceAll("*", match));
  });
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
  const main = subpath === "." ? [pkg.source, pkg.types, pkg.module, pkg.main].filter((t) => t !== undefined) : [];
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
