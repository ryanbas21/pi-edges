import { NodeServices } from "@effect/platform-node";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { it } from "@effect/vitest";
import extension from "../src/index.js";

const spies: Array<ReturnType<typeof vi.spyOn>> = [];
beforeEach(() => {
  for (const method of ["log", "info", "warn", "error", "debug"] as const) spies.push(vi.spyOn(console, method));
});
afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
});

const load = () => {
  const handlers: Record<string, any> = {};
  const tools: Record<string, any> = {};
  const commands: Record<string, any> = {};
  const notes: Array<{ message: string; level: string }> = [];
  extension({
    on: (name: string, handler: any) => (handlers[name] = handler),
    registerTool: (tool: any) => (tools[tool.name] = tool),
    registerCommand: (name: string, command: any) => (commands[name] = command),
  } as any);
  const context = (cwd: string) => ({
    cwd, hasUI: true,
    ui: { notify: (message: string, level: string) => notes.push({ message, level }) },
  });
  return { handlers, tools, commands, notes, context };
};

const bash = { toolCallId: "1", toolName: "bash", input: { command: "touch x" }, content: [] };

const inProject = (
  files: Record<string, string>,
  use: (cwd: string) => Promise<void>,
  remove: ReadonlyArray<string> = [],
) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const cwd = yield* fs.makeTempDirectoryScoped();
    for (const [name, text] of Object.entries(files)) yield* fs.writeFileString(`${cwd}/${name}`, text);
    yield* spawner.exitCode(ChildProcess.make("git", ["init", "-q"], { cwd }));
    yield* spawner.exitCode(ChildProcess.make("git", ["add", "-A"], { cwd }));
    for (const name of remove) yield* fs.remove(`${cwd}/${name}`);
    yield* Effect.promise(() => use(cwd));
  }).pipe(Effect.provide(NodeServices.layer));

const expectSilentConsole = () => {
  for (const spy of spies) expect(spy).not.toHaveBeenCalled();
};

it.effect("nameless manifests and unstaged deletions are not warnings", () => Effect.gen(function*() {
  const pi = load();
  yield* inProject(
    { "package.json": '{"private":true}', "a.ts": "export const a = 1;", "gone.ts": "export const g = 1;" },
    async (cwd) => {
      await pi.handlers.tool_call(bash, pi.context(cwd));
      await pi.handlers.tool_result(bash, pi.context(cwd));
      await pi.handlers.session_shutdown();
    },
    ["gone.ts"],
  );
  expect(pi.notes).toEqual([]);
  expectSilentConsole();
}));

it.effect("a file that overflows the parser is skipped and reported once", () => Effect.gen(function*() {
  const pi = load();
  yield* inProject(
    { "deep.ts": `export const x = ${Array(20000).fill("1").join("+")};`, "a.ts": "export const a = () => fetch('/x');" },
    async (cwd) => {
      await expect(pi.handlers.tool_call(bash, pi.context(cwd))).resolves.toBeUndefined();
      const found = await pi.tools.find_edges.execute("1", { paths: ["a.ts"] }, undefined, undefined, pi.context(cwd));
      expect(found.content[0].text).toContain("[network/high]");
      await pi.handlers.session_shutdown();
    },
  );
  expect(pi.notes).toHaveLength(1);
  expect(pi.notes[0]?.message).toContain("deep.ts");
  expectSilentConsole();
}));

it.effect("bad arguments, aborts and late calls resolve instead of rejecting", () => Effect.gen(function*() {
  const pi = load();
  yield* inProject({ "a.ts": "export const a = 1;" }, async (cwd) => {
    const bad = await pi.tools.find_edges.execute("1", { paths: "a.ts" }, undefined, undefined, pi.context(cwd));
    expect(bad.isError).toBe(true);
    const aborted = new AbortController();
    aborted.abort();
    const stopped = await pi.tools.find_edges.execute("2", { paths: ["a.ts"] }, aborted.signal, undefined, pi.context(cwd));
    expect(stopped.isError).toBe(true);
    await pi.handlers.session_shutdown();
    await expect(pi.handlers.tool_call(bash, pi.context(cwd))).resolves.toBeUndefined();
    await expect(pi.handlers.tool_result(bash, pi.context(cwd))).resolves.toBeUndefined();
  });
  expectSilentConsole();
}));

test("/edges explains itself and offers completions", async () => {
  const pi = load();
  await pi.commands.edges.handler("help", pi.context("."));
  expect(pi.notes[0]?.message).toContain("Usage: /edges <action>");
  expect(pi.commands.edges.getArgumentCompletions("re").map((item: any) => item.value)).toEqual(["report", "refresh"]);
  await pi.handlers.session_shutdown();
});
