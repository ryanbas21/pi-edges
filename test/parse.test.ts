import { posix } from "node:path";
import { expect, test } from "vitest";
import { parseEdgesCommand } from "../src/integration/command.js";
import { analyze } from "../src/analysis/core.js";
import { toFinding } from "../src/effects/edge.js";
import { impactAnalysis } from "../src/analysis/impact.js";
import { linkDetailed } from "../src/analysis/link.js";
import { parseMutation } from "../src/integration/mutation.js";
import { toMermaid } from "../src/presentation/diagram.js";

const join = (from: string, specifier: string) => posix.join(posix.dirname(from), specifier);
const project = (files: Record<string, string>) =>
  linkDetailed(new Map(Object.entries(files).map(([file, text]) => [file, analyze(file, text)])), join);

test("a # in a path does not hide effects", () => {
  const { edges } = project({ "/a#b/x.ts": "export const a = () => fetch('x'); export const b = () => a();" });
  expect(edges.get("/a#b/x.ts")?.map((e) => e.fn)).toEqual(["a", "b"]);
});

test("a private method is one function, not a file and a name", () => {
  const linked = project({ "/c.ts": "export class C { #load() { return fetch('x') } go() { return this.#load() } }" });
  expect(impactAnalysis(linked, "/c.ts", "C.#load").callers.map((c) => c.fn)).toEqual(["C.go"]);
  expect(toMermaid(linked, "/").match(/\(\[/g)).toHaveLength(1);
});

test("cross-file calls print project-relative", () => {
  const { edges } = project({
    "/root/db.ts": "export const save = () => fetch('x');",
    "/root/app.ts": "import { save } from './db.js'; export const run = () => save();",
  });
  const [edge] = edges.get("/root/app.ts")!;
  expect(toFinding(edge!, "/root/app.ts", (f) => posix.relative("/root", f)).primitive).toBe("db.ts#save()");
});

test.each([
  ["bash", { command: "git status" }, "None"],
  ["bash", { command: "cat a > b" }, "Project"],
  ["bash", 42, "Project"],
  ["edit", { path: "a.ts" }, "Files"],
  ["edit", null, "Project"],
  ["read_thing", { path: "a.png" }, "None"],
  ["apply_patch", {}, "Project"],
])("parses a %s mutation", (tool, input, tag) => {
  expect(parseMutation(tool, input)._tag).toBe(tag);
});

test("parses /edges arguments into supported command variants", () => {
  expect(parseEdgesCommand("")).toEqual({ _tag: "overview" });
  expect(parseEdgesCommand("file src/a.ts")).toEqual({ _tag: "file", path: "src/a.ts" });
  expect(parseEdgesCommand("file")._tag).toBe("usage");
  expect(parseEdgesCommand("config skip")).toEqual({ _tag: "config", setting: "skip" });
  expect(parseEdgesCommand("config unknown")).toEqual({ _tag: "usage", message: "Usage: /edges config skip" });
  expect(parseEdgesCommand("config skip extra")._tag).toBe("usage");
  expect(parseEdgesCommand("nope")._tag).toBe("usage");
});
