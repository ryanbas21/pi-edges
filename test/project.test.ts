import { NodeServices } from "@effect/platform-node";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { expect, test } from "vitest";
import { analyze } from "../src/core.js";
import { loadProject, refreshProject } from "../src/project.js";

const factsIn = (_cwd: string, file: string) => Effect.succeed(analyze(file, ""));

test("respects gitignore, and walks everything outside git", async () => {
  const program = Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const cwd = yield* fs.makeTempDirectoryScoped();
    yield* fs.makeDirectory(`${cwd}/generated`);
    yield* fs.makeDirectory(`${cwd}/src`);
    yield* fs.writeFileString(`${cwd}/.gitignore`, "generated/\n");
    yield* fs.writeFileString(`${cwd}/src/.gitignore`, "*.local.ts\n");
    for (const file of ["generated/a.ts", "src/b.ts", "src/c.local.ts"]) yield* fs.writeFileString(`${cwd}/${file}`, "");
    const list = Effect.map(loadProject(cwd, factsIn), (p) => [...p.files.keys()].map((f) => path.relative(cwd, f)).sort());

    expect(yield* list).toEqual(["generated/a.ts", "src/b.ts", "src/c.local.ts"]);
    yield* spawner.exitCode(ChildProcess.make("git", ["init", "-q"], { cwd }));
    expect(yield* list).toEqual(["src/b.ts"]);
  });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(NodeServices.layer)));
});

test("incremental refresh does not introduce an ignored source file", async () => {
  const program = Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const cwd = yield* fs.makeTempDirectoryScoped();
    yield* spawner.exitCode(ChildProcess.make("git", ["init", "-q"], { cwd }));
    yield* fs.makeDirectory(`${cwd}/src`);
    yield* fs.writeFileString(`${cwd}/.gitignore`, "**/*.local.ts\n");
    yield* fs.writeFileString(`${cwd}/src/tracked.ts`, "");
    yield* fs.writeFileString(`${cwd}/src/ignored.local.ts`, "");

    const previous = yield* loadProject(cwd, factsIn);
    expect(previous.files.size).toBe(1);
    const refreshed = yield* refreshProject(cwd, previous, [`${cwd}/src/ignored.local.ts`], factsIn);
    const rebuilt = yield* loadProject(cwd, factsIn);

    expect([...refreshed.files.keys()].sort()).toEqual([...rebuilt.files.keys()].sort());
    expect(path.relative(cwd, [...refreshed.files.keys()][0] ?? "")).toBe("src/tracked.ts");
  });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(NodeServices.layer)));
});

test("incremental refresh reloads source eligibility after a gitignore change", async () => {
  const program = Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const cwd = yield* fs.makeTempDirectoryScoped();
    yield* spawner.exitCode(ChildProcess.make("git", ["init", "-q"], { cwd }));
    yield* fs.makeDirectory(`${cwd}/src`);
    yield* fs.writeFileString(`${cwd}/.gitignore`, "src/ignored.local.ts\n");
    yield* fs.writeFileString(`${cwd}/src/tracked.ts`, "");
    yield* fs.writeFileString(`${cwd}/src/ignored.local.ts`, "");

    const previous = yield* loadProject(cwd, factsIn);
    expect(previous.files.size).toBe(1);
    yield* fs.writeFileString(`${cwd}/.gitignore`, "");
    const refreshed = yield* refreshProject(cwd, previous, [`${cwd}/.gitignore`], factsIn);
    const rebuilt = yield* loadProject(cwd, factsIn);

    expect(refreshed.files.size).toBe(2);
    expect([...refreshed.files.keys()].sort()).toEqual([...rebuilt.files.keys()].sort());
  });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(NodeServices.layer)));
});
