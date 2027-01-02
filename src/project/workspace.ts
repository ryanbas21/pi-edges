import * as Schema from "effect/Schema";

export interface PackageExportsMap { readonly [key: string]: PackageExports }
export type PackageExports = string | null | ReadonlyArray<PackageExports> | PackageExportsMap;

export const PackageExportsSchema: Schema.Codec<PackageExports> = Schema.suspend((): Schema.Codec<PackageExports> =>
  Schema.Union([
    Schema.String,
    Schema.Null,
    Schema.Array(Schema.suspend((): Schema.Codec<PackageExports> => PackageExportsSchema)),
    Schema.Record(Schema.String, Schema.suspend((): Schema.Codec<PackageExports> => PackageExportsSchema)),
  ]),
);

export const PackageManifestSchema = Schema.Struct({
  name: Schema.optionalKey(Schema.String),
  exports: Schema.optionalKey(PackageExportsSchema),
  source: Schema.optionalKey(Schema.String),
  types: Schema.optionalKey(Schema.String),
  module: Schema.optionalKey(Schema.String),
  main: Schema.optionalKey(Schema.String),
});
export type PackageManifest = typeof PackageManifestSchema.Type;

export const PackageSchema = Schema.Struct({
  name: Schema.String,
  manifest: Schema.String,
  exports: Schema.optionalKey(PackageExportsSchema),
  source: Schema.optionalKey(Schema.String),
  types: Schema.optionalKey(Schema.String),
  module: Schema.optionalKey(Schema.String),
  main: Schema.optionalKey(Schema.String),
});
export type Package = typeof PackageSchema.Type;

// Every file path mentioned by one `exports` entry, across all conditions.
const strings = (entry: PackageExports): string[] => {
  if (typeof entry === "string") return [entry];
  if (entry === null) return [];
  return Array.isArray(entry)
    ? entry.flatMap(strings)
    : Object.values(entry).flatMap(strings);
};

// Targets of a wildcard key such as "./features/*", if `subpath` matches it.
const expand = (key: string, entry: PackageExports, subpath: string): string[] => {
  const [before, after] = key.split("*") as [string, string?];
  if (after === undefined || !subpath.startsWith(before) || !subpath.endsWith(after)) return [];
  const match = subpath.slice(before.length, subpath.length - after.length);
  return strings(entry).map((target) => target.replaceAll("*", match));
};

// `exports` is either a map keyed by subpath, or shorthand for the "." entry.
const isSubpathMap = (exports: PackageExports): exports is Readonly<Record<string, PackageExports>> =>
  typeof exports === "object" && exports !== null && !Array.isArray(exports) && Object.keys(exports).some((key) => key.startsWith("."));

const exported = (exports: PackageExports, subpath: string): string[] => {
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
  const main = subpath === "." ? [pkg.source, pkg.types, pkg.module, pkg.main].filter((value): value is string => value !== undefined) : [];
  const rest = subpath === "." ? "index" : subpath.slice(2);
  const declared = [...exported(pkg.exports ?? null, subpath), ...main].flatMap(sources);
  return [...declared, `./src/${rest}`, `./${rest}`];
};

export const findPackage = (packages: ReadonlyArray<Package>, specifier: string) => {
  const parts = specifier.split("/");
  const length = specifier.startsWith("@") ? 2 : 1;
  const pkg = packages.find((p) => p.name === parts.slice(0, length).join("/"));
  return pkg && { pkg, subpath: [".", ...parts.slice(length)].join("/") };
};
