import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import manifest from "../package.json" with { type: "json" };
import { cliCommand } from "../src/cli.js";

const runCheck = (severity: "warning" | "error") => {
  const cwd = mkdtempSync(join(tmpdir(), "pi-edges-check-"));
  const executable = fileURLToPath(new URL("../dist/src/cli-main.js", import.meta.url));
  try {
    mkdirSync(join(cwd, ".pi"));
    mkdirSync(join(cwd, "src"));
    writeFileSync(join(cwd, ".pi/edges.json"), JSON.stringify({
      boundaries: [{ name: "boundary-on-network", include: ["src/**/*.ts"], forbid: ["network"], severity }],
    }));
    writeFileSync(join(cwd, "src/domain.ts"), "export const fetchUser = () => fetch('https://example.com');");
    return spawnSync(process.execPath, [executable, "check"], { cwd, encoding: "utf8" });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
};

test("is discoverable as a Pi package", () => {
  expect(manifest.keywords).toContain("pi-package");
});

test("exposes analyze, check, and baseline as Effect CLI subcommands", () => {
  expect(cliCommand.subcommands.flatMap((group) => group.commands.map((command) => command.name))).toEqual([
    "analyze",
    "check",
    "baseline",
    "graph",
  ]);
});

test("built check CLI succeeds when new boundary findings are warnings", () => {
  const result = runCheck("warning");

  expect(result.stdout).toContain("1 new");
  expect(result.stdout).toContain("warning: boundary-on-network");
  expect(result.status).toBe(0);
});

test("built check CLI fails when new boundary findings are errors", () => {
  const result = runCheck("error");

  expect(result.stdout).toContain("1 new");
  expect(result.stdout).toContain("error: boundary-on-network");
  expect(result.status).toBe(1);
});
