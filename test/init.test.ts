import { expect, test } from "vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { NodeCrypto, NodeServices } from "@effect/platform-node";
import { inferConfig, renderInitSummary, writeInferredConfig } from "../src/init.js";
import { EdgeProject } from "../src/service.js";

// A project whose own naming conventions are visible in the file names.
const SOURCES = {
  "src/domain/decode.utilities.ts": "export const decode = (s: string) => document.createElement('div');",
  "src/state/session.store.ts": "export const write = () => localStorage.setItem('a', 'b');",
  "src/http.ts": "export const load = () => fetch('/x'); export const add = (a: number, b: number) => a + b;",
  "src/domain/api.utilities.ts": "import { load, add } from '../http'; export const viaLoad = () => load(); export const viaAdd = () => add(1, 2);",
  "src/domain/model.interfaces.ts": "export interface Model { readonly id: string }",
  "src/config/read.config.ts": "export const read = () => process.env.HOME;",
  "src/lib/client.ts": "export const post = () => fetch('/y');",
  "src/plain/other.ts": "export const n = 1;",
};

test("init infers boundary rules from filename conventions without project-file registry entries", () => {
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
  expect(utilities.forbid).toEqual(["network", "fs", "storage", "dom", "process", "console", "mutation"]);
  expect(utilities.message).toContain("*.effects.ts");
  expect(config.effects).toEqual([]);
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
    expect(result.newViolations.some((v) => v.fn === "viaLoad" && v.category === "network")).toBe(true);
    expect(result.newViolations.some((v) => v.fn === "viaAdd")).toBe(false);
    const linked = yield* project.link(yield* project.index(cwd));
    const apiEdges = linked.edges.get(`${cwd}/src/domain/api.utilities.ts`) ?? [];
    expect(apiEdges.some((edge) => edge.fn === "viaLoad" && edge.category === "network")).toBe(true);
    expect(apiEdges.some((edge) => edge.fn === "viaAdd")).toBe(false);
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
  expect(summary).toContain("no file-path registry entries were generated");
  expect(summary).toContain("No baseline was written");
  expect(summary).toContain("gitignore");
});
