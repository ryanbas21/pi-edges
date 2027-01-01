import { expect, test } from "vitest";
import { Effect, FileSystem, Layer } from "effect";
import { NodeCrypto, NodeServices } from "@effect/platform-node";
import { inferConfig, renderInitSummary, writeInferredConfig } from "../src/analysis/init.js";
import { EdgeProject } from "../src/project/service.js";
import { readProjectConfig } from "../src/project/config.js";

// A project whose own naming conventions are visible in the file names.
const SOURCES = {
  "src/domain/decode.utilities.ts": "export const decode = (s: string) => document.createElement('div');",
  "src/state/session.store.ts": "export const write = () => localStorage.setItem('a', 'b');",
  "src/http/journey.effects.ts": "export const get = () => fetch('/x');",
  "src/domain/model.interfaces.ts": "export interface Model { readonly id: string }",
  "src/config/read.config.ts": "export const read = () => process.env.HOME;",
  "src/lib/client.ts": "export const post = () => fetch('/y');",
  "src/plain/other.ts": "export const n = 1;",
};

test("init infers boundary rules from filename conventions and registry entries from I/O wrappers", () => {
  const config = inferConfig(SOURCES);
  expect(config.enabled).toBe(true);
  expect(config.suppressions).toEqual([]);
  expect(config.boundaries.map((r) => r.name)).toEqual([
    "utilities-pure",
    "interfaces-type-only",
    "stores-own-state-not-io",
    "config-parse-only",
  ]);
  const utilities = config.boundaries[0]!;
  expect(utilities.include).toContain("**/*.utilities.ts");
  expect(utilities.forbid).toEqual(["network", "fs", "storage", "dom", "process", "console"]);
  expect(utilities.message).toContain("*.effects.ts");
  expect(config.effects.map((e) => `${e.module}=${e.category}`)).toEqual([
    "src/http/journey.effects.ts=network",
    "src/lib/client.ts=network",
    "src/state/session.store.ts=storage",
  ]);
  expect(config.effects.every((e) => e.imports === undefined)).toBe(true);
});

test("init infers only conventions that are actually used, and recognizes emitted js", () => {
  const config = inferConfig({ "lib/a.other.js": "export const a = 1;" });
  expect(config.boundaries).toEqual([]);
  expect(config.effects).toEqual([]);
});

test("project.init scans the real project and a later check uses the inferred rules", async () => {
  const program = Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const cwd = yield* fs.makeTempDirectoryScoped();
    for (const [file, source] of Object.entries(SOURCES)) {
      const parts = file.split("/");
      if (parts.length > 1) yield* fs.makeDirectory(`${cwd}/${parts.slice(0, -1).join("/")}`, { recursive: true });
      yield* fs.writeFileString(`${cwd}/${file}`, source);
    }
    const project = yield* EdgeProject;
    const summary = yield* project.init(cwd);
    expect(summary).toContain("Wrote .pi/edges.json");
    expect(yield* fs.exists(`${cwd}/.pi/edges-baseline.json`)).toBe(false);
    const result = yield* project.check(cwd, yield* project.index(cwd));
    expect(result.rulesChecked).toBe(4);
    expect(result.newViolations.some((v) => v.rule === "utilities-pure" && v.primitive.includes("document"))).toBe(true);
  });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(EdgeProject.layer.pipe(Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layerDigest))))));
});

test("init registry entries resolve project paths and preserve every inferred category", async () => {
  const program = Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const cwd = yield* fs.makeTempDirectoryScoped();
    yield* fs.makeDirectory(`${cwd}/src`, { recursive: true });
    yield* fs.writeFileString(`${cwd}/src/storage.ts`, `
      export const write = () => {
        readFile("data.json");
        fetch("/health");
      };
    `);
    yield* fs.writeFileString(`${cwd}/src/app.ts`, `
      import { write } from "./storage.js";
      export const main = () => write();
    `);

    const project = yield* EdgeProject;
    yield* project.init(cwd);
    const config = yield* readProjectConfig(cwd);
    expect(config?.effects.map((rule) => rule.category)).toEqual(["fs", "network"]);

    const snapshot = yield* project.index(cwd);
    const linked = yield* project.link(snapshot, cwd);
    const findings = linked.edges.get(`${cwd}/src/app.ts`) ?? [];
    expect(findings.map((edge) => edge.category)).toContain("fs");
    expect(findings.map((edge) => edge.category)).toContain("network");
  });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(EdgeProject.layer.pipe(Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layerDigest))))));
});

test("written config seeds no baseline", async () => {
  const program = Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const cwd = yield* fs.makeTempDirectoryScoped();
    const summary = yield* writeInferredConfig(cwd, inferConfig(SOURCES));
    expect(summary).toContain("Wrote .pi/edges.json");
    expect(yield* fs.exists(`${cwd}/.pi/edges-baseline.json`)).toBe(false);
  });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(NodeServices.layer)));
});

test("init summary names the inferred conventions, seeds no baseline, and recommends ignoring emit", () => {
  const summary = renderInitSummary(inferConfig(SOURCES));
  expect(summary).toContain(".pi/edges.json");
  expect(summary).toContain("utilities-pure");
  expect(summary).toContain("src/http/journey.effects.ts");
  expect(summary).toContain("No baseline was written");
  expect(summary).toContain("gitignore");
});
