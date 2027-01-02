import path from "node:path";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { analyze } from "../src/core.js";
import { linkDetailed } from "../src/link.js";

const root = path.resolve("test/fixtures/monorepo-barrels");
const files = [
  "apps/api/src/handler.ts",
  "packages/data/src/index.ts",
  "packages/data/src/user-store.ts",
  "packages/domain/src/index.ts",
  "packages/domain/src/models/index.ts",
  "packages/domain/src/models/user.ts",
];

test("monorepo fixture links nested relative barrels and propagates network effects", () => {
  const facts = new Map(files.map((file) => {
    const absolute = path.join(root, file);
    return [absolute, analyze(absolute, readFileSync(absolute, "utf8"))] as const;
  }));
  const linked = linkDetailed(facts, (from, specifier) => path.resolve(path.dirname(from), specifier));

  const store = linked.edges.get(path.join(root, "packages/data/src/user-store.ts")) ?? [];
  expect(store.some((edge) => edge._tag === "Direct" && edge.primitive === "fetch" && edge.category === "network")).toBe(true);

  const handler = linked.edges.get(path.join(root, "apps/api/src/handler.ts")) ?? [];
  expect(handler.some((edge) => edge._tag === "Call" && edge.fn === "getUserLabel" && edge.category === "network")).toBe(true);

  const domain = linked.edges.get(path.join(root, "packages/domain/src/models/user.ts")) ?? [];
  expect(domain).toEqual([]);
});
