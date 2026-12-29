import { expect, test } from "vitest";
import manifest from "../package.json" with { type: "json" };
import { cliCommand } from "../src/cli.js";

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
