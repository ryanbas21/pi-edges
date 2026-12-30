import { NodeServices } from "@effect/platform-node";
import { Effect, FileSystem } from "effect";
import { expect, test } from "vitest";
import { findEdges } from "../src/core.js";
import extension from "../src/index.js";
import { designNotes, designNotesFor, implementationPromptNudge } from "../src/design.js";

// Test doubles follow the repo's existing pattern (see test/index.test.ts):
// structural `Record<string, any>` mocks for Pi's ~100-method ExtensionAPI.
type Handlers = Record<string, (...args: any[]) => any>;
type TextTool = {
  execute: (
    id: string,
    params: unknown,
    signal: AbortSignal | undefined,
    onUpdate: undefined,
    ctx: { cwd: string },
  ) => Promise<{ content: [{ text: string }] }>;
};
type Tools = Record<string, any>;

const recordExtension = () => {
  const handlers: Handlers = {};
  const tools: Tools = {};
  const commands: Record<string, any> = {};
  extension({
    on: (name: string, handler: any) => { handlers[name] = handler; },
    registerTool: (tool: any) => { tools[tool.name] = tool; },
    registerCommand: (name: string, options: any) => { commands[name] = options; },
  } as any);
  return { handlers, tools, commands };
};

test("design notes separate effect-free functions from the edges they inherit from", () => {
  const notes = designNotesFor([{
    file: "app.ts",
    edges: [
      { fn: "helper", primitive: "fetch", category: "network", confidence: "high", line: 1 },
      { fn: "label", primitive: "mystery()", category: "unknown", confidence: "low", line: 2 },
      { fn: "label", primitive: "Date.now", category: "clock", confidence: "high", line: 3 },
      { fn: "handle", primitive: "db.ts#save()", category: "fs", confidence: "medium", line: 5 },
    ],
  }]);
  expect(notes).toContain("app.ts#label (clock — pass `now` in");
  expect(notes).toContain("app.ts#handle");
  expect(notes).toContain("uses file effects via db.ts#save()");
  expect(notes).toContain("app.ts#label — unresolved call `mystery()`");
  expect(notes).toContain("app.ts#helper — reaches network through fetch");
  expect(notes).not.toContain("could not read");
});

test("design notes say what to do when nothing is detected and when every function is effectful", () => {
  const empty = designNotesFor([{ file: "pure.ts", edges: [] }]);
  expect(empty).toContain("pure.ts: no effects detected");
  expect(empty).toContain("does not prove purity");

  const shell = designNotesFor([{ file: "io.ts", edges: [{ fn: "load", primitive: "fetch", category: "network", confidence: "high", line: 1 }] }]);
  expect(shell).toContain("No effect-free functions found: add pure helpers here rather than effects");
});

test("design notes combine core candidates and edges across files and ignore unresolved files", () => {
  const notes = designNotes(["pure.ts", "io.ts", "missing.ts"], (file) =>
    file === "missing.ts" ? undefined : file === "pure.ts" ? [] : [{ fn: "save", primitive: "writeFile", category: "fs", confidence: "high", line: 3 }]);
  expect(notes).toContain("missing.ts: not indexed");
  expect(notes).toContain("pure.ts: no effects detected; candidate pure/core module. Keep it effect-free");
  expect(notes).toContain("io.ts [fs]: io.ts#save");
  expect(notes.indexOf("Pure/core candidates")).toBeLessThan(notes.indexOf("Existing effect edges"));
});

const notesFor = (source: string) => designNotes(["a.ts"], () => findEdges("a.ts", source));

test("`new Date()` is reported as a direct effect, not an empty one", () => {
  const notes = notesFor("export const now = () => new Date()");
  expect(notes).toContain("a.ts#now — reaches clock through new Date()");
  expect(notes).toContain("a.ts#now (clock — pass `now` in to make it pure)");
});

test("a same-file caller inherits the effect and is not told to inject it", () => {
  const notes = notesFor("const stamp = () => Date.now()\nexport const run = () => stamp()");
  expect(notes).toContain("a.ts#run currently uses clock effects via stamp()");
  expect(notes).not.toContain("a.ts#run (clock");
  expect(notes).not.toContain("a.ts#run pure");
});

test("unresolved calls are never presented as pure", () => {
  const notes = notesFor("export const w = (fs: any) => fs.writeFileString('a', 'b')");
  expect(notes).toContain("a.ts: purity unknown");
  expect(notes).not.toContain("candidate pure/core");
  expect(notes).not.toContain("Keep it effect-free");

  const mixed = notesFor("export const w = (db: any) => db.save(Date.now())");
  expect(mixed).toContain("pass `now` in)");
  expect(mixed).not.toContain("to make it pure");
  expect(mixed).not.toContain("pure by passing");
});

test("the before_agent_start nudge triggers on implementation work in TS/JS only", () => {
  expect(implementationPromptNudge("Add token refresh to packages/oidc-client")).toContain("find_edges");
  expect(implementationPromptNudge("Fix the retry bug in src/retry.ts")).toContain("find_edges");
  expect(implementationPromptNudge("Refactor the parser")).toContain("find_edges");
  expect(implementationPromptNudge("Export the graph as a diagram")).toBeUndefined();
  expect(implementationPromptNudge("Why is Date.now impure?")).toBeUndefined();
  expect(implementationPromptNudge("Convert these notes to markdown")).toBeUndefined();
});

test("planning tools come first, with when/why descriptions and find_edges guidelines", () => {
  const { tools } = recordExtension();
  expect(Object.keys(tools)).toEqual(["find_edges", "trace_effect", "impact_analysis", "check_boundaries", "export_graph"]);
  expect(tools.find_edges.promptSnippet).toContain("before editing");
  const guidelines = tools.find_edges.promptGuidelines.join("\n");
  expect(guidelines).toContain("Before implementing");
  expect(guidelines).toContain("find_edges");
  expect(guidelines).toContain("check_boundaries");
  expect(guidelines).toContain("trace_effect");
  expect(guidelines).toContain("export_graph");
  expect(tools.find_edges.description).toContain("Call before editing");
  expect(tools.find_edges.description).toContain("effect-free");
  expect(tools.trace_effect.description).toContain("find_edges");
  expect(tools.impact_analysis.description).toContain("before editing");
  expect(tools.check_boundaries.description).toContain("after edits");
  expect(tools.export_graph.description).toContain("only when a diagram is requested");
});

test("find_edges returns design notes, boundary violations point to owning modules, and trace lines are readable", async () => {
  const { tools, handlers } = recordExtension();
  const program = Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem;
    const cwd = yield* fs.makeTempDirectoryScoped();
    yield* fs.makeDirectory(`${cwd}/.pi`, { recursive: true });
    yield* fs.writeFileString(`${cwd}/.pi/edges.json`, JSON.stringify({
      boundaries: [{ name: "pure-core", include: ["src/core/**"], forbid: ["fs", "network"] }],
    }, null, 2));
    yield* fs.makeDirectory(`${cwd}/src/core`, { recursive: true });
    yield* fs.writeFileString(`${cwd}/src/core/save.ts`, "import { writeFileSync } from 'node:fs'; export const save = () => writeFileSync('a', 'b');");
    yield* fs.writeFileString(`${cwd}/app.ts`, "export const label = () => Date.now();\nimport { save } from './src/core/save.js';\nexport const run = () => save();");

    const found = yield* Effect.promise(() => (tools.find_edges as TextTool).execute("1", { paths: ["app.ts", "missing.ts"] }, undefined, undefined, { cwd }));
    const text = found.content[0].text;
    expect(text).toContain("Design notes:");
    expect(text).toContain("app.ts#label (clock — pass `now` in");
    expect(text).toContain("run currently uses file effects via src/core/save.ts#save()");
    expect(text).toContain("Next: keep new effects in app.ts; keep app.ts#label pure by passing `now` in.");

    const traced = yield* Effect.promise(() => (tools.trace_effect as TextTool).execute("2", { file: "app.ts", fn: "run" }, undefined, undefined, { cwd }));
    expect(traced.content[0].text).not.toContain("\\n");
    expect(traced.content[0].text).toContain("src/core/save.ts#save:1");

    const boundaries = yield* Effect.promise(() => (tools.check_boundaries as TextTool).execute("3", {}, undefined, undefined, { cwd }));
    expect(boundaries.content[0].text).toContain("Suggested owners (find_edges):");
    expect(boundaries.content[0].text).toContain("src/core/save.ts");
    expect(boundaries.content[0].text).toContain("Design next step: call find_edges");
  });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(NodeServices.layer)));
  await handlers.session_shutdown();
});

test("implementation prompts get a find_edges line appended to the system prompt", async () => {
  const { handlers } = recordExtension();
  const design = await handlers.before_agent_start({ messageType: "user", prompt: "Implement caching in src/cache.ts", systemPrompt: "base prompt" }, {});
  expect(design.systemPrompt.startsWith("base prompt")).toBe(true);
  expect(design.systemPrompt).toContain("pi-edges:");
  expect(design.systemPrompt).toContain("only the target files");
  expect(design.systemPrompt).toContain("rather than repository-wide");
  const question = await handlers.before_agent_start({ messageType: "user", prompt: "What does the export_graph diagram show?", systemPrompt: "base prompt" }, {});
  expect(question).toBeUndefined();
  const custom = await handlers.before_agent_start({ messageType: "custom", message: { content: [] }, systemPrompt: "base prompt" }, {});
  expect(custom).toBeUndefined();
  await handlers.session_shutdown();
});

test("model guidance prefers narrow file/function scopes over repository-wide output", () => {
  const { tools } = recordExtension();
  const guidelines = tools.find_edges.promptGuidelines.join("\n");
  expect(tools.find_edges.description).toContain("only the TS/JS files");
  expect(tools.find_edges.description).toContain("Do not pass");
  expect(guidelines).toContain("only the files you expect to edit");
  expect(guidelines).toContain("whole repository");
  expect(guidelines).toContain("narrow");
  expect(tools.trace_effect.description).toContain("one function");
  expect(tools.impact_analysis.description).toContain("one function");
  expect(tools.export_graph.description).toContain("whole call graph");
  expect(tools.export_graph.promptGuidelines).toBeDefined();
});

test("the bundled skill teaches narrow file and function scopes", async () => {
  const { readFile } = await import("node:fs/promises");
  const skill = await readFile(new URL("../skills/edges-first-design/SKILL.md", import.meta.url), "utf8");
  expect(skill).toContain("on only the files that own the change");
  expect(skill).toContain("repository root");
  expect(skill).toContain("large");
  expect(skill).toContain("one function");
  expect(skill).toContain("whole call graph");
});
