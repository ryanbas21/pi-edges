import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const manifest = JSON.parse(readFileSync("package.json", "utf8"));

const sourceFiles = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = `${directory}/${entry.name}`;
    return entry.isDirectory() ? sourceFiles(path) : [path];
  });

describe("packaging", () => {
  // The barrel loads NodeRedis, whose `redis` peer pi does not install.
  it("never imports the @effect/platform-node barrel", () => {
    for (const file of sourceFiles("src")) {
      expect(readFileSync(file, "utf8")).not.toMatch(/["']@effect\/platform-node["']/);
    }
  });

  it("keeps effect and platform-node on one exact version", () => {
    expect(manifest.dependencies["@effect/platform-node"]).toBe(manifest.dependencies.effect);
  });

  // npm tarballs carry only dist; git installs build it through `prepare`.
  it("points pi at built files", () => {
    expect(manifest.scripts.prepare).toContain("tsc --noCheck");
    for (const path of manifest.pi.extensions) expect(existsSync(path)).toBe(true);
  });
});

describe("effect imports", () => {
  // A barrel import makes Node evaluate every module it re-exports.
  it("imports each Effect module directly", () => {
    for (const file of sourceFiles("src")) {
      expect(readFileSync(file, "utf8")).not.toMatch(/^import [^;]*from ["']effect(\/(cli|process|crypto|persistence))?["']/m);
    }
  });
});
