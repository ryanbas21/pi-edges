import path from "node:path";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { analyze } from "../src/core.js";
import { linkDetailed } from "../src/link.js";

const root = path.resolve("test/fixtures/di-database");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

test("dependency-injected database repository fixture keeps unknown behavior explicit", () => {
  const files = ["src/handler.ts", "src/user-service.ts", "src/user-repository.ts"];
  const facts = new Map(files.map((file) => {
    const absolute = path.join(root, file);
    return [absolute, analyze(absolute, read(file))] as const;
  }));
  const linked = linkDetailed(facts, (from, specifier) => path.resolve(path.dirname(from), specifier));

  const service = linked.edges.get(path.join(root, "src/user-service.ts")) ?? [];
  expect(service.some((edge) => edge._tag === "Unresolved" && edge.category === "unknown")).toBe(true);

  // The handler invokes the service factory; createHandler is a declaration, not a call site.
  const handler = linked.edges.get(path.join(root, "src/handler.ts")) ?? [];
  expect(handler.some((edge) => edge._tag === "Call" && edge.target.fn === "createUserService")).toBe(true);

  const repository = facts.get(path.join(root, "src/user-repository.ts"))!;
  expect(repository.edges).toEqual([]);
});
