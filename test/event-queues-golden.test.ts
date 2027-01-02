import path from "node:path";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { analyze } from "../src/core.js";
import { linkDetailed } from "../src/link.js";

const root = path.resolve("test/fixtures/event-queues");
const files = ["src/order-service.ts", "src/event-publisher.ts", "src/queue-adapter.ts", "src/order-consumer.ts"];

test("event and queue fixture detects transport effects but leaves broker semantics unknown", () => {
  const facts = new Map(files.map((file) => {
    const absolute = path.join(root, file);
    return [absolute, analyze(absolute, readFileSync(absolute, "utf8"))] as const;
  }));
  const linked = linkDetailed(facts, (from, specifier) => path.resolve(path.dirname(from), specifier));

  const adapter = linked.edges.get(path.join(root, "src/queue-adapter.ts")) ?? [];
  expect(adapter.some((edge) => edge._tag === "Direct" && edge.primitive === "fetch" && edge.category === "network")).toBe(true);

  const consumer = linked.edges.get(path.join(root, "src/order-consumer.ts")) ?? [];
  expect(consumer.some((edge) => edge._tag === "Call" && edge.fn === "onOrderCreated" && edge.category === "network")).toBe(true);

  const publisher = linked.edges.get(path.join(root, "src/event-publisher.ts")) ?? [];
  expect(publisher.some((edge) => edge._tag === "Unresolved" && edge.category === "unknown")).toBe(true);
});
