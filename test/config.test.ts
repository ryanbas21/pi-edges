import { NodeServices } from "@effect/platform-node";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { expect, test } from "vitest";
import { ProjectConfigSchema, configState, disableProjectConfig, readProjectConfig } from "../src/config.js";

const scoped = <A, E>(program: Effect.Effect<A, E, FileSystem.FileSystem>) =>
  Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(NodeServices.layer)));

test("an absent config, an explicit empty config and a config with rules stay distinct", async () => {
  await scoped(Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const cwd = yield* fs.makeTempDirectoryScoped();
    expect(yield* configState(cwd)).toBe("missing");
    yield* fs.makeDirectory(`${cwd}/.pi`);
    yield* fs.writeFileString(`${cwd}/.pi/edges.json`, JSON.stringify({ boundaries: [], effects: [] }));
    expect(yield* configState(cwd)).toBe("empty");
    yield* fs.writeFileString(`${cwd}/.pi/edges.json`, JSON.stringify({ enabled: false }));
    expect(yield* configState(cwd)).toBe("disabled");
    yield* fs.writeFileString(`${cwd}/.pi/edges.json`, JSON.stringify({ boundaries: [{ name: "x", include: [], forbid: [] }] }));
    expect(yield* configState(cwd)).toBe("configured");
  }));
});

test("skipping configuration is persisted per project and reset by deleting the file", async () => {
  await scoped(Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const cwd = yield* fs.makeTempDirectoryScoped();
    yield* disableProjectConfig(cwd);
    expect(yield* configState(cwd)).toBe("disabled");
    yield* fs.remove(`${cwd}/.pi/edges.json`);
    expect(yield* configState(cwd)).toBe("missing");
  }));
});

test("invalid JSON and invalid rule shapes fail schema decoding instead of becoming defaults", async () => {
  await scoped(Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const cwd = yield* fs.makeTempDirectoryScoped();
    yield* fs.makeDirectory(`${cwd}/.pi`);
    const file = `${cwd}/.pi/edges.json`;
    yield* fs.writeFileString(file, "{");
    expect((yield* Effect.exit(configState(cwd)))._tag).toBe("Failure");
    expect((yield* Effect.exit(readProjectConfig(cwd)))._tag).toBe("Failure");
    yield* fs.writeFileString(file, JSON.stringify({ boundaries: [{ name: "x", include: [42], forbid: [] }] }));
    expect((yield* Effect.exit(configState(cwd)))._tag).toBe("Failure");
  }));
});

test("normalized project config schema rejects unbranded empty effect identities", () => {
  expect(() => Schema.decodeUnknownSync(ProjectConfigSchema)({
    enabled: true,
    effects: [{ module: "", imports: ["readFile"], category: "fs" }],
    boundaries: [],
    suppressions: [],
  })).toThrow();
});
