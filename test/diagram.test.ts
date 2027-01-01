import path from "node:path";
import { expect, test } from "vitest";
import { analyze } from "../src/analysis/core.js";
import { linkDetailed } from "../src/analysis/link.js";
import { toMermaid } from "../src/presentation/diagram.js";

test("exports cross-file calls and terminal effect nodes as Mermaid", () => {
  const root = "/project";
  const db = path.join(root, "db.ts");
  const app = path.join(root, "app.ts");
  const files = new Map([
    [db, analyze(db, "export const save = () => fetch('/api');")],
    [app, analyze(app, "import { save } from './db.js'; export const handle = () => save();")],
  ]);
  const linked = linkDetailed(files, (from, specifier) => path.resolve(path.dirname(from), specifier));
  const mermaid = toMermaid(linked, root);
  expect(mermaid).toContain("flowchart LR");
  expect(mermaid).toContain("app.ts#handle");
  expect(mermaid).toContain("db.ts#save");
  expect(mermaid).toContain("network/high: fetch");
  expect(mermaid).toContain("-->|L1|");
});
