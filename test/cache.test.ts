import { NodeCrypto, NodeServices } from "@effect/platform-node";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { expect, test } from "vitest";
import { makeCache } from "../src/cache.js";
import { analyze, edgesOf } from "../src/core.js";
import { toFinding } from "../src/edge.js";
import { link } from "../src/link.js";

test("persists, reuses and invalidates by content", async () => {
  const program = Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const cwd = yield* fs.makeTempDirectoryScoped();
    const directory = `${cwd}/.pi/cache/edges`;
    const run = Effect.flatMap(makeCache, (cache) => Effect.flatMap(cache.beginIndex(cwd), (index) => index.factsIn("a.ts"))).pipe(Effect.map((facts) => edgesOf("a.ts", facts).map((e) => toFinding(e, "a.ts"))));

    yield* fs.writeFileString(`${cwd}/a.ts`, "const f = () => fetch('/x');");
    expect((yield* run).map((e) => e.primitive)).toEqual(["fetch"]);

    yield* fs.writeFileString(`${cwd}/a.ts`, "const g = () => fetch('/x'); const f = () => g();");
    yield* run;
    const stored = yield* Effect.forEach(
      (yield* fs.readDirectory(directory)).filter((n) => n !== ".gitignore"),
      (n) => fs.readFileString(`${directory}/${n}`),
    );
    expect(stored.join()).toContain('"from":"f","to":"g"');
    yield* fs.writeFileString(`${cwd}/a.ts`, "const f = () => fetch('/x');");
    yield* run;

    // Tamper with the stored entry: a fresh cache must read it back.
    const [id] = (yield* fs.readDirectory(directory)).filter((n) => n !== ".gitignore");
    const json = yield* fs.readFileString(`${directory}/${id}`);
    yield* fs.writeFileString(`${directory}/${id}`, json.replace('"fetch"', '"from-disk"'));
    expect((yield* run)[0]?.primitive).toBe("from-disk");

    yield* fs.writeFileString(`${cwd}/a.ts`, "const f = () => Date.now();");
    expect((yield* run)[0]?.primitive).toBe("Date.now");

    yield* fs.writeFileString(`${directory}/${id}`, "not json");
    expect((yield* run)[0]?.primitive).toBe("Date.now");
    // Valid JSON with an invalid cache shape must also be recomputed.
    yield* fs.writeFileString(`${directory}/${id}`, JSON.stringify({ key: "stale", facts: {} }));
    expect((yield* run)[0]?.primitive).toBe("Date.now");
  });
  const layers = Layer.mergeAll(NodeServices.layer, NodeCrypto.layerDigest);
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(layers)));
});

test("invalidates cached facts when the custom effect registry changes", async () => {
  const program = Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const cwd = yield* fs.makeTempDirectoryScoped();
    yield* fs.writeFileString(`${cwd}/a.ts`, 'import { connect } from "@acme/db"; export const run = () => connect();');
    const run = Effect.flatMap(makeCache, (cache) => Effect.flatMap(cache.beginIndex(cwd), (index) => index.factsIn("a.ts"))).pipe(Effect.map((facts) => edgesOf("a.ts", facts).map((e) => toFinding(e, "a.ts"))));
    expect((yield* run).map((edge) => edge.category)).toEqual(["unknown"]);
    if (!(yield* fs.exists(`${cwd}/.pi`))) yield* fs.makeDirectory(`${cwd}/.pi`);
    yield* fs.writeFileString(`${cwd}/.pi/edges.json`, JSON.stringify({
      effects: [{ module: "@acme/db", imports: ["connect"], category: "storage" }],
    }));
    expect((yield* run).map((edge) => edge.category)).toEqual(["storage"]);
  });
  const layers = Layer.mergeAll(NodeServices.layer, NodeCrypto.layerDigest);
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(layers)));
});

test("cached facts are the same as freshly analyzed ones", async () => {
  const source = "import { Client } from './client.js'; export const make = () => new Client();";
  const program = Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const cwd = yield* fs.makeTempDirectoryScoped();
    yield* fs.writeFileString(`${cwd}/a.ts`, source);
    const run = Effect.flatMap(makeCache, (cache) => Effect.flatMap(cache.beginIndex(cwd), (index) => index.factsIn("a.ts")));
    yield* run;
    // A new cache instance has nothing in memory, so this comes from disk.
    expect(yield* run).toEqual(analyze(`${cwd}/a.ts`, source));
  });
  const layers = Layer.mergeAll(NodeServices.layer, NodeCrypto.layerDigest);
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(layers)));
});

test.each([
  ["a constructed function", "export function Client() { fetch('/x') }"],
  ["a constructor that only calls a helper", "const send = () => fetch('/x'); export class Client { constructor() { send() } }"],
])("`new` keeps the effects of %s", (_, client) => {
  const project = new Map([
    ["/client.ts", analyze("/client.ts", client)],
    ["/a.ts", analyze("/a.ts", "import { Client } from './client.js'; export const make = () => new Client();")],
  ]);
  const edges = link(project, (_from, specifier) => specifier.replace(".", ""));
  expect(edges.get("/a.ts")?.map((edge) => edge.category)).toContain("network");
});
