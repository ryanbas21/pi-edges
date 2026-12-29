import { NodeServices } from "@effect/platform-node";
import { Effect, FileSystem, Path } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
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
