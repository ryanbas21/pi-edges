import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { NodeServices } from "@effect/platform-node";
import { expect, test } from "vitest";
import { readFileSync } from "node:fs";
import extension from "../src/index.js";

// Same test-double convention as test/index.test.ts and test/design.test.ts.
const recordExtension = () => {
  const handlers: Record<string, any> = {};
  const tools: Record<string, any> = {};
  const commands: Record<string, any> = {};
  extension({
    on: (name: string, handler: any) => { handlers[name] = handler; },
    registerTool: (tool: any) => { tools[tool.name] = tool; },
    registerCommand: (name: string, options: any) => { commands[name] = options; },
  } as any);
  return { handlers, tools, commands };
};

const inTempProject = async (run: (cwd: string, fs: FileSystem.FileSystem) => Promise<void>) => {
  const program = Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const cwd = yield* fs.makeTempDirectoryScoped();
    yield* fs.writeFileString(`${cwd}/pure.utilities.ts`, "export const warn = () => console.warn('x');");
    yield* Effect.promise(() => run(cwd, fs));
  });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(NodeServices.layer)));
};

const ui = (answers: boolean[], notices: string[]) => ({
  hasUI: true,
  ui: {
    confirm: () => { notices.push("confirm"); return Promise.resolve(answers.shift() ?? false); },
    select: (_title: string, options: string[]) => {
      notices.push(`select:${options.join("|")}`);
      return Promise.resolve(options[0]);
    },
    notify: (message: string) => notices.push(message),
  },
});

test("check_boundaries without config asks to generate, writes it on yes, and runs the check", async () => {
  const { tools, handlers } = recordExtension();
  const notices: string[] = [];
  await inTempProject(async (cwd) => {
    const ctx = { cwd, ...ui([true], notices) };
    const result = await tools.check_boundaries.execute("1", {}, undefined, undefined, ctx);
    expect(notices).toContain("confirm");
    expect(result.content[0].text).toContain("Wrote .pi/edges.json");
    expect(result.content[0].text).toContain("utilities-pure");
    expect(readFileSync(`${cwd}/.pi/edges.json`, "utf8")).toContain("utilities-pure");
  });
  await handlers.session_shutdown();
});

test("declining once runs an advisory check that never claims to be clean", async () => {
  const { tools, handlers } = recordExtension();
  const notices: string[] = [];
  await inTempProject(async (cwd) => {
    const ctx = { cwd, ...ui([false], notices) };
    const result = await tools.check_boundaries.execute("1", {}, undefined, undefined, ctx);
    expect(result.content[0].text).toContain("Advisory mode");
    expect(result.content[0].text).not.toContain("pure core modules look clean");
    expect(notices.some((n) => n.includes("/edges init"))).toBe(true);
    expect(() => readFileSync(`${cwd}/.pi/edges.json`)).toThrow();
  });
  await handlers.session_shutdown();
});

test("'don't ask again' is persisted for the project and disables later checks", async () => {
  const { tools, handlers } = recordExtension();
  const notices: string[] = [];
  await inTempProject(async (cwd) => {
    const ctx = { cwd, ...ui([], notices) };
    await tools.check_boundaries.execute("1", {}, undefined, undefined, {
      ...ctx,
      ui: { ...ctx.ui, confirm: () => Promise.resolve(true), select: () => Promise.resolve("Never for this project") },
    });
    const second = await tools.check_boundaries.execute("2", {}, undefined, undefined, {
      ...ctx,
      ui: { ...ctx.ui, confirm: () => Promise.reject(new Error("must not prompt again")) },
    });
    expect(second.content[0].text).toContain("disabled");
  });
  await handlers.session_shutdown();
});

test("without a UI the advice is given once, with no fabricated interactivity", async () => {
  const { tools, handlers } = recordExtension();
  await inTempProject(async (cwd) => {
    const result = await tools.check_boundaries.execute("1", {}, undefined, undefined, { cwd, hasUI: false });
    expect(result.content[0].text).toContain("no rules configured");
    expect(result.content[0].text).toContain("/edges init");
    expect(result.content[0].text).not.toContain("pure core modules look clean");
  });
  await handlers.session_shutdown();
});

test("/edges init works headlessly and /edges config skip persists the opt-out", async () => {
  const { handlers, commands } = recordExtension();
  await inTempProject(async (cwd) => {
    const outputs: string[] = [];
    const ctx = { cwd, hasUI: true, ui: { notify: (m: string) => outputs.push(m) } };
    await commands.edges.handler("check", ctx);
    expect(outputs.join("\n")).toContain("no rules configured");
    await commands.edges.handler("init", ctx);
    expect(outputs.join("\n")).toContain("Wrote .pi/edges.json");
    await commands.edges.handler("config skip", ctx);
    outputs.length = 0;
    await commands.edges.handler("check", ctx);
    expect(outputs.join("\n")).toContain("disabled");
  });
  await handlers.session_shutdown();
});
