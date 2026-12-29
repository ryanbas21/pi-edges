import { NodeCrypto, NodeServices } from "@effect/platform-node";
import { Effect, FileSystem, Layer } from "effect";
import { expect, test } from "vitest";
import { makeCache } from "../src/cache.js";
import { edgesOf } from "../src/core.js";

test("persists, reuses and invalidates by content", async () => {
  const program = Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const cwd = yield* fs.makeTempDirectoryScoped();
    const directory = `${cwd}/.pi/cache/edges`;
    const run = Effect.flatMap(makeCache, (factsIn) => factsIn(cwd, "a.ts")).pipe(Effect.map(edgesOf));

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
  });
  const layers = Layer.mergeAll(NodeServices.layer, NodeCrypto.layerDigest);
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(layers)));
});

test("invalidates cached facts when the custom effect registry changes", async () => {
  const program = Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const cwd = yield* fs.makeTempDirectoryScoped();
    yield* fs.writeFileString(`${cwd}/a.ts`, 'import { connect } from "@acme/db"; export const run = () => connect();');
    const run = Effect.flatMap(makeCache, (factsIn) => factsIn(cwd, "a.ts")).pipe(Effect.map(edgesOf));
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
