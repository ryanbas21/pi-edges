import { expect, test } from "vitest";
import { functionId, primitiveOf, unresolved, type Direct, type ViaCall } from "../src/effects/edge.js";

test("projects direct effects without exposing edge variants to consumers", () => {
  const edge: Direct = {
    _tag: "Direct",
    fn: "load",
    primitive: "fetch",
    category: "network",
    confidence: "high",
    line: 4,
  };

  expect(primitiveOf(edge, "/app.ts")).toBe("fetch");
});

test("projects unresolved calls as call expressions", () => {
  expect(primitiveOf(unresolved("load", "readRemote", 8), "/app.ts")).toBe("readRemote()");
});

test("projects inherited calls relative to the finding file", () => {
  const edge: ViaCall = {
    _tag: "Call",
    fn: "load",
    target: functionId("/app.ts", "request"),
    category: "network",
    confidence: "medium",
    line: 12,
  };

  expect(primitiveOf(edge, "/app.ts")).toBe("request()");
});

test("projects cross-file calls using the supplied file display function", () => {
  const edge: ViaCall = {
    _tag: "Call",
    fn: "load",
    target: functionId("/project/lib/client.ts", "request"),
    category: "network",
    confidence: "medium",
    line: 12,
  };

  expect(primitiveOf(edge, "/project/app.ts", (file) => file.replace("/project/", "")))
    .toBe("lib/client.ts#request()");
});
