import { expect, test } from "vitest";
import { functionId } from "../src/effects/edge.js";
import { taint } from "../src/graph/graph.js";

const id = (fn: string) => functionId("/app.ts", fn);

test("does not retain an unknown edge when a callee later gains a concrete effect", () => {
  const inherited = taint(
    [
      { at: id("middle"), category: "unknown" },
      { at: id("leaf"), category: "network" },
    ],
    [
      { from: id("caller"), to: id("middle"), line: 2 },
      { from: id("middle"), to: id("leaf"), line: 5 },
    ],
  );

  expect(inherited).toEqual([
    {
      file: "/app.ts",
      edge: {
        _tag: "Call",
        fn: "caller",
        target: id("middle"),
        category: "network",
        confidence: "medium",
        line: 2,
      },
    },
    {
      file: "/app.ts",
      edge: {
        _tag: "Call",
        fn: "middle",
        target: id("leaf"),
        category: "network",
        confidence: "medium",
        line: 5,
      },
    },
  ]);
});

test("propagates unknown through a chain only when no concrete effect is known", () => {
  const inherited = taint(
    [{ at: id("leaf"), category: "unknown" }],
    [
      { from: id("middle"), to: id("leaf"), line: 5 },
      { from: id("caller"), to: id("middle"), line: 2 },
    ],
  );

  expect(inherited.map(({ edge }) => [edge.fn, edge.category, edge.confidence])).toEqual([
    ["middle", "unknown", "low"],
    ["caller", "unknown", "low"],
  ]);
});
