import { NodeServices } from "@effect/platform-node";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { it } from "@effect/vitest";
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
    notify: (message: string) => widgets.push(message.split("\n")),
  } });
  expect(widgets[0]?.join(" ")).toContain("pi-edges project overview");
  expect(widgets[0]?.join(" ")).toContain("Source files:");
  await handlers.session_shutdown();
}, 15_000);

it.effect("an edit that taints a caller in another file is reported", () => Effect.gen(function*() {
  const handlers: Record<string, any> = {};
  const tools: Record<string, any> = {};
  extension({ on: (n: string, h: any) => (handlers[n] = h), registerTool: (t: any) => (tools[t.name] = t), registerCommand: () => undefined } as any);
  const tool = tools.find_edges;
    const fs = yield* FileSystem.FileSystem;
    const cwd = yield* fs.makeTempDirectoryScoped();
    yield* fs.writeFileString(`${cwd}/db.ts`, "export const save = () => 1;");
    yield* fs.writeFileString(`${cwd}/app.ts`, "import { save } from './db.js'; export const run = () => save();");
    const call = { toolCallId: "1", toolName: "write", input: { path: "db.ts" }, content: [] };
    yield* Effect.promise(() => handlers.tool_call(call, { cwd }));
    yield* fs.writeFileString(`${cwd}/db.ts`, "export const save = () => fetch('/x');");
    const warning: any = yield* Effect.promise(() => handlers.tool_result(call, { cwd }));
    expect(warning.content[0].text).toContain("ARCHITECTURAL CHANGE DETECTED");
    expect(warning.content[0].text).toContain("Function: db.ts#save");
    expect(warning.content[0].text).toContain("1 resolved callers");
    expect(warning.content[0].text).toContain("Confidence:");
    expect(warning.content[0].text).toContain("High");
    const found: any = yield* Effect.promise(() => tool.execute("2", { paths: ["app.ts"] }, undefined, undefined, { cwd }));
    expect(found.content[0].text).toContain("app.ts:1 run -> db.ts#save() [network/medium]");
  yield* Effect.promise(() => handlers.session_shutdown());
}).pipe(Effect.provide(NodeServices.layer)));

it.effect("watches shell mutations, including newly-created files after a failed command", () => Effect.gen(function*() {
  const handlers: Record<string, any> = {};
  extension({ on: (name: string, handler: any) => (handlers[name] = handler), registerTool: () => undefined, registerCommand: () => undefined } as any);
    const fs = yield* FileSystem.FileSystem;
    const cwd = yield* fs.makeTempDirectoryScoped();
    const call = { toolCallId: "shell-1", toolName: "bash", input: { command: "cat file && generate-file" }, content: [] };
    yield* Effect.promise(() => handlers.tool_call(call, { cwd }));
    yield* fs.writeFileString(`${cwd}/created.ts`, "export const run = () => fetch('/x');");
    const warning: any = yield* Effect.promise(() => handlers.tool_result({ ...call, isError: true }, { cwd }));
    expect(warning.content[0].text).toContain("created.ts");
    expect(warning.content[0].text).toContain("Effect:\n  fetch (network)");
    handlers.tool_execution_end({ toolCallId: "shell-1" });
    yield* Effect.promise(() => handlers.session_shutdown());
  }).pipe(Effect.provide(NodeServices.layer)));

it.effect("cleans baselines when a tool ends without a tool_result", () => Effect.gen(function*() {
  const handlers: Record<string, any> = {};
  extension({ on: (name: string, handler: any) => (handlers[name] = handler), registerTool: () => undefined, registerCommand: () => undefined } as any);
    const fs = yield* FileSystem.FileSystem;
    const cwd = yield* fs.makeTempDirectoryScoped();
    const call = { toolCallId: "blocked-1", toolName: "write", input: { path: "later.ts" }, content: [] };
    yield* Effect.promise(() => handlers.tool_call(call, { cwd }));
    handlers.tool_execution_end({ toolCallId: "blocked-1" });
    yield* fs.writeFileString(`${cwd}/later.ts`, "export const run = () => fetch('/x');");
    expect(yield* Effect.promise(() => handlers.tool_result({ ...call, isError: false }, { cwd }))).toBeUndefined();
    yield* Effect.promise(() => handlers.session_shutdown());
  }).pipe(Effect.provide(NodeServices.layer)));

it.effect("edges command supports file lookup and refresh", () => Effect.gen(function*() {
  const handlers: Record<string, any> = {};
  const commands: Record<string, any> = {};
  extension({
    on: (name: string, handler: any) => (handlers[name] = handler),
    registerTool: () => undefined,
    registerCommand: (name: string, command: any) => (commands[name] = command),
  } as any);
    const fs = yield* FileSystem.FileSystem;
    const cwd = yield* fs.makeTempDirectoryScoped();
    yield* fs.writeFileString(`${cwd}/service.ts`, "export const load = () => fetch('/api');");
    const widgets: Array<ReadonlyArray<string> | undefined> = [];
    const ctx = { cwd, hasUI: true, ui: {
      notify: (message: string) => widgets.push(message.split("\n")),
      } };
    yield* Effect.promise(() => commands.edges.handler("file service.ts", ctx));
    expect(widgets[0]?.join(" ")).toContain("service.ts:1 load -> fetch [network/high]");
    yield* Effect.promise(() => commands.edges.handler("refresh", ctx));
    expect(widgets[1]?.join(" ")).toContain("Indexed 1 source files");
  yield* Effect.promise(() => handlers.session_shutdown());
  }).pipe(Effect.provide(NodeServices.layer)));

it.effect("trace_effect tool explains cross-file call paths", () => Effect.gen(function*() {
  const handlers: Record<string, any> = {};
  const tools: Record<string, any> = {};
  extension({
    on: (name: string, handler: any) => (handlers[name] = handler),
    registerTool: (tool: any) => (tools[tool.name] = tool),
    registerCommand: () => undefined,
  } as any);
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
  yield* Effect.promise(() => handlers.session_shutdown());
  }).pipe(Effect.provide(NodeServices.layer)));


it.effect("find_edges reports unresolved calls and analysis scope", () => Effect.gen(function*() {
  const handlers: Record<string, any> = {};
  const tools: Record<string, any> = {};
  extension({
    on: (name: string, handler: any) => (handlers[name] = handler),
    registerTool: (tool: any) => (tools[tool.name] = tool),
    registerCommand: () => undefined,
  } as any);
  const fs = yield* FileSystem.FileSystem;
  const cwd = yield* fs.makeTempDirectoryScoped();
  yield* fs.writeFileString(
    `${cwd}/app.ts`,
    "import { missing } from './missing.js'; export const run = () => { missing(); mystery(); };",
  );

  const result: any = yield* Effect.promise(() =>
    tools.find_edges.execute("scope-1", { paths: ["app.ts", "absent.ts"] }, undefined, undefined, { cwd }),
  );
  const output = result.content[0].text;
  expect(output).toContain("Analysis completeness:");
  expect(output).toContain("Requested files: 2 (1 analyzed, 1 unavailable)");
  expect(output).toContain("Status: Partial");
  expect(output).toContain("Unresolved calls:");
  expect(output).toContain("mystery()");
  expect(output).toContain("Reason: No statically-resolved function target");
  expect(output).toContain("Treat the caller as having unknown behavior");
  expect(output).toContain('could not be resolved in the indexed project or workspace packages');
  expect(output).toContain("Check the import path, workspace package configuration");
  expect(output).toContain("Unresolved imported calls:");
  expect(output).toContain("[MissingModule]");
  expect(output).toContain("absent.ts: could not read");
  yield* Effect.promise(() => handlers.session_shutdown());
}).pipe(Effect.provide(NodeServices.layer)));


it.effect("namespace import failures are reported once with the requested member", () => Effect.gen(function*() {
  const handlers: Record<string, any> = {};
  const tools: Record<string, any> = {};
  extension({
    on: (name: string, handler: any) => (handlers[name] = handler),
    registerTool: (tool: any) => (tools[tool.name] = tool),
    registerCommand: () => undefined,
  } as any);
  const fs = yield* FileSystem.FileSystem;
  const cwd = yield* fs.makeTempDirectoryScoped();
  yield* fs.writeFileString(
    `${cwd}/app.ts`,
    'import * as repo from "./missing.js"; export const run = () => repo.save();',
  );
  const result: any = yield* Effect.promise(() =>
    tools.find_edges.execute("namespace-1", { paths: ["app.ts"] }, undefined, undefined, { cwd }),
  );
  const output = result.content[0].text;
  expect(output).toContain("Unresolved calls: 0");
  expect(output).toContain("Unresolved imports: 1");
  expect(output).toContain("-> save from");
  expect(output.match(/app.ts#run:1 -> save/g)).toHaveLength(1);
  yield* Effect.promise(() => handlers.session_shutdown());
}).pipe(Effect.provide(NodeServices.layer)));


it.effect("find_edges signals when unresolved detail lists are truncated", () => Effect.gen(function*() {
  const handlers: Record<string, any> = {};
  const tools: Record<string, any> = {};
  extension({
    on: (name: string, handler: any) => (handlers[name] = handler),
    registerTool: (tool: any) => (tools[tool.name] = tool),
    registerCommand: () => undefined,
  } as any);
  const fs = yield* FileSystem.FileSystem;
  const cwd = yield* fs.makeTempDirectoryScoped();
  const calls = Array.from({ length: 31 }, (_, index) => `mystery${index}();`).join(" ");
  yield* fs.writeFileString(`${cwd}/app.ts`, `export const run = () => { ${calls} };`);
  const result: any = yield* Effect.promise(() =>
    tools.find_edges.execute("truncated-1", { paths: ["app.ts"] }, undefined, undefined, { cwd }),
  );
  expect(result.content[0].text).toContain("Unresolved calls: 31");
  expect(result.content[0].text).toContain("... additional unresolved entries omitted");
  yield* Effect.promise(() => handlers.session_shutdown());
}).pipe(Effect.provide(NodeServices.layer)));
