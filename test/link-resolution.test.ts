import { posix } from "node:path";
import { expect, test } from "vitest";
import { analyze } from "../src/analysis/core.js";
import { linkDetailed } from "../src/analysis/link.js";

const join = (from: string, specifier: string) => posix.join(posix.dirname(from), specifier);
const facts = (path: string, source: string) => analyze(path, source);

test("ambiguous star exports are not resolved by whichever barrel is visited first", () => {
  const project = new Map([
    ["/app.ts", facts("/app.ts", "import { run } from './barrel'; export const main = () => run();")],
    ["/barrel.ts", facts("/barrel.ts", "export * from './a'; export * from './b';")],
    ["/a.ts", facts("/a.ts", "export const run = () => fetch('/a');")],
    ["/b.ts", facts("/b.ts", "export const run = () => fetch('/b');")],
  ]);
  const linked = linkDetailed(project, join);
  expect(linked.importResolutions).toHaveLength(1);
  expect(linked.importResolutions[0]?._tag).toBe("AmbiguousExport");
  expect(linked.calls).toHaveLength(0);
  expect(linked.edges.get("/app.ts")?.some((edge) => edge._tag === "Unresolved")).toBe(true);
});

test("missing modules and missing named exports have distinct outcomes", () => {
  const missingModule = new Map([
    ["/app.ts", facts("/app.ts", "import { run } from './absent'; export const main = () => run();")],
  ]);
  expect(linkDetailed(missingModule, join).importResolutions[0]?._tag).toBe("MissingModule");

  const missingExport = new Map([
    ["/app.ts", facts("/app.ts", "import { run } from './lib'; export const main = () => run();")],
    ["/lib.ts", facts("/lib.ts", "export const other = () => 1;")],
  ]);
  expect(linkDetailed(missingExport, join).importResolutions[0]?._tag).toBe("MissingExport");
});

test("cyclic star exports are explicit and do not create a guessed call edge", () => {
  const project = new Map([
    ["/app.ts", facts("/app.ts", "import { run } from './a'; export const main = () => run();")],
    ["/a.ts", facts("/a.ts", "export * from './b';")],
    ["/b.ts", facts("/b.ts", "export * from './a';")],
  ]);
  const linked = linkDetailed(project, join);
  expect(linked.importResolutions[0]?._tag).toBe("CyclicExport");
  expect(linked.calls).toHaveLength(0);
});
