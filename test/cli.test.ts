import { expect, test } from "vitest";
import { cliCommand } from "../src/cli.js";

test("exposes analyze, check, and baseline as Effect CLI subcommands", () => {
  expect(cliCommand.subcommands.flatMap((group) => group.commands.map((command) => command.name))).toEqual([
    "analyze",
    "check",
    "baseline",
    "graph",
  ]);
});
