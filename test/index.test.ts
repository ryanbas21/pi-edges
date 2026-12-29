import { NodeServices } from "@effect/platform-node";
import { Effect, FileSystem } from "effect";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import extension from "../src/index.js";

test("shell warns on a new effect and serves find_edges", async () => {
  const handlers: Record<string, any> = {};
  const tools: Record<string, any> = {};
  const commands: Record<string, any> = {};
  extension({ on: (n: string, h: any) => (handlers[n] = h), registerTool: (t: any) => (tools[t.name] = t), registerCommand: (n: string, c: any) => (commands[n] = c) } as any);
  const tool = tools.find_edges;
  const cwd = fileURLToPath(new URL("..", import.meta.url));
  const call = { toolCallId: "1", toolName: "write", input: { path: "src/index.ts" }, content: [] };
  await handlers.tool_call(call, { cwd });
  expect(await handlers.tool_result(call, { cwd })).toBeUndefined();
  const result = await tool.execute("2", { paths: ["src/core.ts", "nope.ts"] }, undefined, undefined, { cwd });
  expect(result.content[0].text).toContain("nope.ts: could not read");
  expect(tool.parameters.properties.paths.type).toBe("array");
  const widgets: Array<ReadonlyArray<string> | undefined> = [];
  await commands.edges.handler("overview", { cwd, hasUI: true, ui: {
    setWidget: (_key: string, lines: ReadonlyArray<string> | undefined) => widgets.push(lines),
  } });
  expect(widgets[0]?.join(" ")).toContain("pi-edges project overview");
  expect(widgets[0]?.join(" ")).toContain("Source files:");
  await commands.edges.handler("clear", { cwd, hasUI: true, ui: {
    setWidget: (_key: string, lines: ReadonlyArray<string> | undefined) => widgets.push(lines),
  } });
  expect(widgets[1]).toBeUndefined();
  await handlers.session_shutdown();
});

test("an edit that taints a caller in another file is reported", async () => {
  const handlers: Record<string, any> = {};
  const tools: Record<string, any> = {};
  extension({ on: (n: string, h: any) => (handlers[n] = h), registerTool: (t: any) => (tools[t.name] = t), registerCommand: () => undefined } as any);
  const tool = tools.find_edges;
  const program = Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const cwd = yield* fs.makeTempDirectoryScoped();
    yield* fs.writeFileString(`${cwd}/db.ts`, "export const save = () => 1;");
    yield* fs.writeFileString(`${cwd}/app.ts`, "import { save } from './db.js'; export const run = () => save();");
    const call = { toolCallId: "1", toolName: "write", input: { path: "db.ts" }, content: [] };
    yield* Effect.promise(() => handlers.tool_call(call, { cwd }));
    yield* fs.writeFileString(`${cwd}/db.ts`, "export const save = () => fetch('/x');");
    const warning: any = yield* Effect.promise(() => handlers.tool_result(call, { cwd }));
    expect(warning.content[0].text).toContain("app.ts:1 run -> ");
    const found: any = yield* Effect.promise(() => tool.execute("2", { paths: ["app.ts"] }, undefined, undefined, { cwd }));
    expect(found.content[0].text.split("\n")[0]).toBe("app.ts:1 run -> db.ts#save() [network/medium]");
  });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(NodeServices.layer)));
  await handlers.session_shutdown();
});

test("watches shell mutations, including newly-created files after a failed command", async () => {
  const handlers: Record<string, any> = {};
  extension({ on: (name: string, handler: any) => (handlers[name] = handler), registerTool: () => undefined, registerCommand: () => undefined } as any);
  const program = Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const cwd = yield* fs.makeTempDirectoryScoped();
    const call = { toolCallId: "shell-1", toolName: "bash", input: { command: "cat file && generate-file" }, content: [] };
    yield* Effect.promise(() => handlers.tool_call(call, { cwd }));
    yield* fs.writeFileString(`${cwd}/created.ts`, "export const run = () => fetch('/x');");
    const warning: any = yield* Effect.promise(() => handlers.tool_result({ ...call, isError: true }, { cwd }));
    expect(warning.content[0].text).toContain("created.ts");
    expect(warning.content[0].text).toContain("[network/high]");
    handlers.tool_execution_end({ toolCallId: "shell-1" });
    yield* Effect.promise(() => handlers.session_shutdown());
  });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(NodeServices.layer)));
});

test("cleans baselines when a tool ends without a tool_result", async () => {
  const handlers: Record<string, any> = {};
  extension({ on: (name: string, handler: any) => (handlers[name] = handler), registerTool: () => undefined, registerCommand: () => undefined } as any);
  const program = Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const cwd = yield* fs.makeTempDirectoryScoped();
    const call = { toolCallId: "blocked-1", toolName: "write", input: { path: "later.ts" }, content: [] };
    yield* Effect.promise(() => handlers.tool_call(call, { cwd }));
    handlers.tool_execution_end({ toolCallId: "blocked-1" });
    yield* fs.writeFileString(`${cwd}/later.ts`, "export const run = () => fetch('/x');");
    expect(yield* Effect.promise(() => handlers.tool_result({ ...call, isError: false }, { cwd }))).toBeUndefined();
    yield* Effect.promise(() => handlers.session_shutdown());
  });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(NodeServices.layer)));
});

test("edges command supports file lookup and refresh", async () => {
  const handlers: Record<string, any> = {};
  const commands: Record<string, any> = {};
  extension({
    on: (name: string, handler: any) => (handlers[name] = handler),
    registerTool: () => undefined,
    registerCommand: (name: string, command: any) => (commands[name] = command),
  } as any);
  const program = Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const cwd = yield* fs.makeTempDirectoryScoped();
    yield* fs.writeFileString(`${cwd}/service.ts`, "export const load = () => fetch('/api');");
    const widgets: Array<ReadonlyArray<string> | undefined> = [];
    const ctx = { cwd, hasUI: true, ui: {
      setWidget: (_key: string, lines: ReadonlyArray<string> | undefined) => widgets.push(lines),
      } };
    yield* Effect.promise(() => commands.edges.handler("file service.ts", ctx));
    expect(widgets[0]?.join(" ")).toContain("service.ts:1 load -> fetch [network/high]");
    yield* Effect.promise(() => commands.edges.handler("refresh", ctx));
    expect(widgets[1]?.join(" ")).toContain("Indexed 1 source files");
  });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(NodeServices.layer)));
  await handlers.session_shutdown();
});

test("trace_effect tool explains cross-file call paths", async () => {
  const handlers: Record<string, any> = {};
  const tools: Record<string, any> = {};
  extension({
    on: (name: string, handler: any) => (handlers[name] = handler),
    registerTool: (tool: any) => (tools[tool.name] = tool),
    registerCommand: () => undefined,
  } as any);
  const program = Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const cwd = yield* fs.makeTempDirectoryScoped();
    yield* fs.writeFileString(`${cwd}/db.ts`, "export const save = () => fetch('/api');");
    yield* fs.writeFileString(`${cwd}/app.ts`, "import { save } from './db.js'; export const handle = () => save();");
    const result: any = yield* Effect.promise(() =>
      tools.trace_effect.execute("trace-1", { file: "app.ts", fn: "handle" }, undefined, undefined, { cwd }),
    );
    expect(result.content[0].text).toContain("[network/high]");
    expect(result.content[0].text).toContain("app.ts#handle:1");
    expect(result.content[0].text).toContain("db.ts#save:1");
    expect(result.content[0].text).toContain("fetch:1");
    expect(result.details.traces).toHaveLength(1);
  });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(NodeServices.layer)));
  await handlers.session_shutdown();
});
