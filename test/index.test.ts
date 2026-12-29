import { NodeServices } from "@effect/platform-node";
import { Effect, FileSystem } from "effect";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import extension from "../src/index.ts";

test("shell warns on a new effect and serves find_edges", async () => {
  const handlers: Record<string, any> = {};
  let tool: any;
  extension({ on: (n: string, h: any) => (handlers[n] = h), registerTool: (t: any) => (tool = t) } as any);
  const cwd = fileURLToPath(new URL("..", import.meta.url));
  const call = { toolCallId: "1", toolName: "write", input: { path: "src/index.ts" }, content: [] };
  await handlers.tool_call(call, { cwd });
  expect(await handlers.tool_result(call, { cwd })).toBeUndefined();
  const result = await tool.execute("2", { paths: ["src/core.ts", "nope.ts"] }, undefined, undefined, { cwd });
  expect(result.content[0].text).toContain("nope.ts: could not read");
  expect(tool.parameters.properties.paths.type).toBe("array");
  await handlers.session_shutdown();
});

test("an edit that taints a caller in another file is reported", async () => {
  const handlers: Record<string, any> = {};
  let tool: any;
  extension({ on: (n: string, h: any) => (handlers[n] = h), registerTool: (t: any) => (tool = t) } as any);
  const program = Effect.gen(function* () {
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
    expect(found.content[0].text).toBe("app.ts:1 run -> db.ts#save() [network]");
  });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(NodeServices.layer)));
  await handlers.session_shutdown();
});
