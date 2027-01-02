import { posix } from "node:path";
import { expect, test } from "vitest";
import { analyze } from "../src/core.js";
import { linkDetailed } from "../src/link.js";

const root = "/repo";
const files = {
  [root + "/apps/api/src/handler.ts"]: `import { createUser } from "@acme/domain";
import { localFormat } from "@app-local/format";
export const handle = () => createUser();
export const format = () => localFormat("Ada");`,
  [root + "/packages/domain/src/index.ts"]: `import { insertUser } from "@acme/data/database";
export const createUser = () => insertUser();
export const normalizeName = (value: string) => value.trim().toLowerCase();`,
  [root + "/packages/data/src/database.ts"]: `export const insertUser = () => fetch("/users", { method: "POST" });`,
};
const project = new Map(Object.entries(files).map(([path, source]) => [path, analyze(path, source)]));
const packages = [
  {
    name: "@acme/domain",
    manifest: root + "/packages/domain/package.json",
    exports: { ".": { types: "./dist/index.d.ts", import: "./dist/index.js" } },
  },
  {
    name: "@acme/data",
    manifest: root + "/packages/data/package.json",
    exports: { "./database": { types: "./dist/database.d.ts", import: "./dist/database.js" } },
  },
];
const linked = linkDetailed(project, (from, specifier) => posix.join(posix.dirname(from), specifier), packages);
const app = root + "/apps/api/src/handler.ts";

test("workspace package names and package.json subpath exports propagate effects", () => {
  expect(linked.importResolutions.filter((r) => r._tag === "Resolved")).toHaveLength(2);
  expect(linked.edges.get(app)).toEqual(expect.arrayContaining([
    expect.objectContaining({ fn: "handle", category: "network" }),
  ]));
});

test("tsconfig paths aliases remain explicitly unresolved without config-aware resolution", () => {
  expect(linked.importResolutions).toEqual(expect.arrayContaining([
    expect.objectContaining({
      _tag: "MissingModule",
      local: "localFormat",
      specifier: "@app-local/format",
    }),
  ]));
  expect(linked.edges.get(app)).toEqual(expect.arrayContaining([
    expect.objectContaining({ fn: "format", category: "unknown" }),
  ]));
});

test("pure exports remain non-detections", () => {
  expect(linked.edges.get(root + "/packages/domain/src/index.ts")?.some(
    (edge) => edge.fn === "normalizeName",
  )).toBe(false);
});
