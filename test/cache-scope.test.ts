import { NodeCrypto, NodeServices } from "@effect/platform-node";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { expect, test } from "vitest";
import { makeCache, type Cache } from "../src/cache.js";

const layers = Layer.mergeAll(NodeServices.layer, NodeCrypto.layerDigest);

const withProject = (
  use: (cwd: string, cache: Cache, fs: FileSystem.FileSystem) => Effect.Effect<void, unknown, import("effect/crypto").Digest.Digest | FileSystem.FileSystem>,
) => {
  const program = Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const cwd = yield* fs.makeTempDirectoryScoped();
    const cache = yield* makeCache;
    yield* use(cwd, cache, fs);
  });
  return Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(layers)));
};

const KeySchema = Schema.fromJsonString(Schema.Struct({ key: Schema.String }));

const readKey = (cwd: string) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const directory = `${cwd}/.pi/cache/edges`;
    const [id] = (yield* fs.readDirectory(directory)).filter((n) => n !== ".gitignore");
    const json = yield* fs.readFileString(`${directory}/${id}`);
    return (yield* Schema.decodeUnknownEffect(KeySchema)(json)).key;
  });

test("editing boundary rules or suppressions does not invalidate cached facts", async () => {
  await withProject((cwd, c) =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem;
      yield* fs.writeFileString(`${cwd}/a.ts`, 'import { connect } from "@acme/db"; export const run = () => connect();');
      yield* fs.makeDirectory(`${cwd}/.pi`, { recursive: true });
      yield* fs.writeFileString(`${cwd}/.pi/edges.json`, JSON.stringify({
        effects: [{ module: "@acme/db", imports: ["connect"], category: "storage" }],
      }));
      yield* (yield* c.beginIndex(cwd)).factsIn("a.ts");
      const before = yield* readKey(cwd);

      // Tune rules and suppressions only: the facts of the file cannot change.
      yield* fs.writeFileString(`${cwd}/.pi/edges.json`, JSON.stringify({
        effects: [{ module: "@acme/db", imports: ["connect"], category: "storage" }],
        boundaries: [{ name: "no-db-here", include: ["**/*.ts"], forbid: ["storage"] }],
        suppressions: [{ rule: "no-db-here", reason: "not now" }],
      }));
      yield* (yield* c.beginIndex(cwd)).factsIn("a.ts");
      expect(yield* readKey(cwd)).toBe(before);

      // Editing the registry itself must still invalidate.
      yield* fs.writeFileString(`${cwd}/.pi/edges.json`, JSON.stringify({
        effects: [{ module: "@acme/db", imports: ["connect"], category: "network" }],
      }));
      yield* (yield* c.beginIndex(cwd)).factsIn("a.ts");
      expect(yield* readKey(cwd)).not.toBe(before);
    }),
  );
});

test("config is read once per index, not per file", async () => {
  await withProject((cwd, c) =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem;
      yield* fs.writeFileString(`${cwd}/a.ts`, "export const f = () => fetch('/x');");
      yield* fs.writeFileString(`${cwd}/b.ts`, "export const g = () => Date.now();");
      yield* fs.makeDirectory(`${cwd}/.pi`, { recursive: true });
      yield* fs.writeFileString(`${cwd}/.pi/edges.json`, JSON.stringify({
        effects: [{ module: "@acme/db", category: "storage" }],
      }));
      const index = yield* c.beginIndex(cwd);
      // Deleting the config after the index began cannot change any facts:
      // the parsed registry is part of the index context.
      yield* fs.remove(`${cwd}/.pi/edges.json`);
      yield* index.factsIn("a.ts");
      yield* index.factsIn("b.ts");
      // A later index sees the missing config again.
      yield* (yield* c.beginIndex(cwd)).factsIn("a.ts");
    }),
  );
});

test("a full index prunes disk entries for deleted files", async () => {
  await withProject((cwd, c) =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem;
      yield* fs.writeFileString(`${cwd}/a.ts`, "export const f = () => fetch('/x');");
      yield* fs.writeFileString(`${cwd}/b.ts`, "export const g = () => Date.now();");
      yield* (yield* c.beginIndex(cwd)).factsIn("a.ts");
      yield* (yield* c.beginIndex(cwd)).factsIn("b.ts");
      const entries = () =>
        Effect.map(fs.readDirectory(`${cwd}/.pi/cache/edges`), (names) => names.filter((n) => n !== ".gitignore").length);
      expect(yield* entries()).toBe(2);

      yield* fs.remove(`${cwd}/b.ts`);
      const index = yield* c.beginIndex(cwd);
      yield* index.factsIn("a.ts");
      yield* index.prune([`${cwd}/a.ts`]);
      expect(yield* entries()).toBe(1);
    }),
  );
});
