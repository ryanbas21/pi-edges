import path from "node:path";
import { expect, test } from "vitest";
import { analyze } from "../src/core.js";
import { linkDetailed } from "../src/link.js";

const root = "/golden";

const link = (sources: Readonly<Record<string, string>>) => {
  const facts = new Map(Object.entries(sources).map(([file, source]) => {
    const absolute = path.join(root, file);
    return [absolute, analyze(absolute, source)] as const;
  }));
  return linkDetailed(facts, (from, specifier) => path.resolve(path.dirname(from), specifier));
};

test("Express-style request flow detects a direct network effect and propagates it to the route", () => {
  const project = link({
    "express/users.ts": `
      export const listUsers = async () => fetch("/users");
    `,
    "express/routes.ts": `
      import { listUsers } from "./users.js";
      export const getUsers = () => listUsers();
    `,
  });

  const direct = project.edges.get(path.join(root, "express/users.ts")) ?? [];
  expect(direct.filter((edge) => edge._tag === "Direct").map((edge) => [edge.fn, edge.primitive, edge.category]))
    .toContainEqual(["listUsers", "fetch", "network"]);

  const route = project.edges.get(path.join(root, "express/routes.ts")) ?? [];
  expect(route.some((edge) => edge._tag === "Call" && edge.fn === "getUsers" && edge.category === "network"))
    .toBe(true);
});

test("dependency-injected Node service preserves unknown repository behavior", () => {
  const facts = analyze(path.join(root, "node/service.ts"), `
    export const persistUser = (
      repository: { save: (user: string) => void },
      user: string,
    ) => repository.save(user);
  `);

  expect(facts.edges.some((edge) =>
    edge._tag === "Unresolved" && edge.fn === "persistUser" && edge.category === "unknown",
  )).toBe(true);
  expect(facts.edges.some((edge) => edge._tag === "Direct" && edge.category === "network")).toBe(false);
});

test("functional TypeScript calculation remains effect-free", () => {
  const facts = analyze(path.join(root, "functional/subtotal.ts"), `
    export const subtotal = (prices: readonly number[]) =>
      prices.length === 0 ? 0 : prices[0]!;
  `);

  expect(facts.edges).toEqual([]);
});
