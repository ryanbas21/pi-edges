import { expect, test } from "vitest";
import { detectPrimitives, inferConfig, inferEffects, renderInitSummary } from "../src/analysis/init.js";

test("init registers every distinct I/O category in a wrapper file", () => {
  const config = inferConfig({
    "src/platform/runtime.effects.ts": `
      import { execSync } from "node:child_process";
      export const run = async () => {
        await fetch("/health");
        await fs.readFile("config.json");
        return execSync("uname");
      };
    `,
  });
  expect(config.effects).toEqual([
    { module: "src/platform/runtime.effects.ts", category: "fs" },
    { module: "src/platform/runtime.effects.ts", category: "network" },
    { module: "src/platform/runtime.effects.ts", category: "process" },
  ]);
});

test("init excludes test sources from inferred effect registry", () => {
  expect(inferEffects({
    "src/runtime.ts": "export const run = () => fetch('/x');",
    "src/runtime.test.ts": "export const run = () => fetch('/test');",
    "test/runtime.ts": "export const run = () => fetch('/test');",
    "src/__tests__/runtime.ts": "export const run = () => fetch('/test');",
  })).toEqual([{ module: "src/runtime.ts", category: "network" }]);
});

test("syntax detection ignores comments and string contents", () => {
  const facts = detectPrimitives("src/plain.ts", `
    // fetch("/comment") and localStorage
    const documentation = "readFile('/example'); new WebSocket('/socket')";
    export const value = 1;
  `);
  expect(facts).toEqual([]);
});

test("detection facts retain primitive and source line", () => {
  expect(detectPrimitives("src/api.ts", "export const get = () => fetch('/x');")).toEqual([
    { file: "src/api.ts", category: "network", primitive: "fetch", line: 1 },
  ]);
});

test("filename fallback applies only when no concrete primitive is found", () => {
  expect(inferEffects({ "src/client.https.ts": "export const get = () => fetch('/x');" })).toEqual([
    { module: "src/client.https.ts", category: "network" },
  ]);
  expect(inferEffects({ "src/client.storage.ts": "export const get = () => localStorage.getItem('x');" })).toEqual([
    { module: "src/client.storage.ts", category: "storage" },
  ]);
});

test("existing inferred filename conventions are unchanged", () => {
  const config = inferConfig({
    "src/domain/decode.utilities.ts": "export const decode = (s: string) => document.createElement('div');",
    "src/state/session.store.ts": "export const write = () => localStorage.setItem('a', 'b');",
    "src/http/journey.effects.ts": "export const get = () => fetch('/x');",
    "src/lib/client.ts": "export const request = (url: string) => fetch(url);",
    "src/domain/model.interfaces.ts": "export interface Model { readonly id: string }",
    "src/config/read.config.ts": "export const read = () => process.env.HOME;",
    "src/plain/other.ts": "export const n = 1;",
  });
  expect(config.boundaries.map((r) => r.name)).toEqual([
    "utilities-pure", "interfaces-type-only", "stores-own-state-not-io", "config-parse-only",
  ]);
  expect(config.effects.map((e) => `${e.module}=${e.category}`)).toEqual([
    "src/http/journey.effects.ts=network",
    "src/lib/client.ts=network",
    "src/state/session.store.ts=storage",
  ]);
});

test("summary names inferred conventions and effect categories", () => {
  const summary = renderInitSummary(inferConfig({
    "src/runtime.effects.ts": "export const run = () => fetch('/x')",
  }));
  expect(summary).toContain("src/runtime.effects.ts -> network");
});
