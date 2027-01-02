import * as Schema from "effect/Schema";
import { expect, test } from "vitest";
import { FactsSchema, analyze } from "../src/analysis/core.js";

test("analyzer returns facts parsed by the durable facts schema", () => {
  const facts = analyze("/project/app.ts", "export const load = () => fetch('/x');");
  expect(Schema.decodeUnknownSync(FactsSchema)(facts)).toEqual(facts);
  expect(facts.edges).toMatchObject([{ _tag: "Direct", category: "network" }]);
});

test("durable facts schema rejects invalid edge variants and malformed pending facts", () => {
  expect(() => Schema.decodeUnknownSync(FactsSchema)({
    edges: [{ _tag: "Direct", fn: "load", line: 1, primitive: "fetch", category: "invalid", confidence: "high" }],
    calls: [],
    pending: [],
    imports: [],
    exports: [],
  })).toThrow();

  expect(() => Schema.decodeUnknownSync(FactsSchema)({
    edges: [],
    calls: [],
    pending: [{ from: "load", local: "save", line: "not-a-line" }],
    imports: [],
    exports: [],
  })).toThrow();
});
