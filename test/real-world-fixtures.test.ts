import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { analyze } from "../src/core.js";
import { linkDetailed } from "../src/link.js";

const fixtureRoot = path.resolve("test/fixtures/express-api");
const manifest = JSON.parse(readFileSync(path.join(fixtureRoot, "fixture.json"), "utf8"));

const project = new Map(manifest.files.map((file: string) => {
  const absolute = path.join(fixtureRoot, file);
  return [absolute, analyze(absolute, readFileSync(absolute, "utf8"))] as const;
}));

const linked = linkDetailed(project, (from, specifier) =>
  path.resolve(path.dirname(from), specifier),
);

const edgesAt = (file: string) => linked.edges.get(path.join(fixtureRoot, file)) ?? [];

test("Express-style multi-file fixture matches manually reviewed detections", () => {
  for (const expected of manifest.expected.detections) {
    expect(edgesAt(expected.file)).toContainEqual(
      expect.objectContaining({
        _tag: expected.kind,
        fn: expected.fn,
        category: expected.category,
        ...(expected.primitive === undefined ? {} : { primitive: expected.primitive }),
      }),
    );
  }
});

test("Express-style multi-file fixture records unresolved behavior separately", () => {
  for (const expected of manifest.expected.unresolvedBehavior) {
    expect(edgesAt(expected.file)).toContainEqual(
      expect.objectContaining({
        _tag: "Unresolved",
        fn: expected.fn,
        primitive: expected.primitive,
        category: expected.category,
      }),
    );
  }
});

test("Express-style multi-file fixture asserts intentional non-detections", () => {
  for (const expected of manifest.expected.nonDetections) {
    expect(edgesAt(expected.file).some((edge) =>
      edge.fn === expected.fn && edge.category === expected.category,
    )).toBe(false);
  }
});

test("fixture documents known limitations independently of analyzer expectations", () => {
  expect(manifest.expected.knownLimitations.length).toBeGreaterThan(0);
});
