import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import manifest from "../package.json" with { type: "json" };
import { cliCommand } from "../src/integration/cli.js";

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

const unconfigured = () => {
  const cwd = mkdtempSync(join(tmpdir(), "pi-edges-init-"));
  mkdirSync(join(cwd, "src"));
  writeFileSync(join(cwd, "src/get.effects.ts"), "export const get = () => fetch('/x');");
  writeFileSync(join(cwd, "src/pure.utilities.ts"), "export const log = () => console.warn('x');");
  const executable = fileURLToPath(new URL("../dist/src/cli-main.js", import.meta.url));
  const run = (args: string[]) => spawnSync(process.execPath, [executable, ...args], { cwd, encoding: "utf8" });
  return { cwd, run, cleanup: () => rmSync(cwd, { recursive: true, force: true }) };
};

test("check without project config refuses with remediation instead of a green 0-rule verdict", () => {
  const { run, cleanup } = unconfigured();
  try {
    const result = run(["check"]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("pi-edges init");
    expect(result.stdout).not.toContain("0 new");
  } finally {
    cleanup();
  }
});

test("init writes a reviewable config without a baseline, and check then uses it", () => {
  const { run, cleanup } = unconfigured();
  try {
    const init = run(["init"]);
    expect(init.status).toBe(0);
    expect(init.stdout).toContain("Wrote .pi/edges.json");
    expect(init.stdout).toContain("utilities-pure");
    expect(init.stdout).toContain("No baseline was written");
    const check = run(["check"]);
    expect(check.stdout).toContain("utilities-pure");
    expect(check.stdout).toContain("console");
  } finally {
    cleanup();
  }
});

test("built CLI reports the package version", () => {
  const executable = fileURLToPath(new URL("../dist/src/cli-main.js", import.meta.url));
  const result = spawnSync(process.execPath, [executable, "--version"], { encoding: "utf8" });
  expect(result.status).toBe(0);
  expect(result.stdout).toContain(manifest.version);
  expect(result.stdout).not.toContain("0.0.0");
});

test("is discoverable as a Pi package", () => {
  expect(manifest.keywords).toContain("pi-package");
});

test("exposes analyze, check, and baseline as Effect CLI subcommands", () => {
  expect(cliCommand.subcommands.flatMap((group) => group.commands.map((command) => command.name))).toEqual([
    "analyze",
    "check",
    "baseline",
    "graph",
    "init",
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
