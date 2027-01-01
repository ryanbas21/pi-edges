// `/edges <args>` parsed into the command to run.
export const ACTIONS = [
  ["overview", "Counts of files and effects by category"],
  ["report", "Overview plus every file with effects"],
  ["file", "Effects in one file: /edges file <path>"],
  ["check", "Boundary rule violations"],
  ["refresh", "Re-index the project"],
  ["baseline", "Accept current violations as known"],
  ["init", "Generate .pi/edges.json from detected conventions"],
  ["config", "Project settings: /edges config skip (disable boundaries)"],
] as const;

type Simple = Exclude<(typeof ACTIONS)[number][0], "file" | "config">;

export type ConfigSetting = "skip";

export type EdgesCommand =
  | { _tag: Simple }
  | { _tag: "file"; path: string }
  | { _tag: "config"; setting: ConfigSetting }
  | { _tag: "usage"; message: string };

const USAGE = ["Usage: /edges <action>", ...ACTIONS.map(([name, help]) => `  ${name.padEnd(9)} ${help}`)].join("\n");

export const parseEdgesCommand = (args: string): EdgesCommand => {
  const [action = "overview", ...rest] = args.trim().split(/\s+/).filter(Boolean);
  if (action === "config") {
    const setting = rest.join(" ");
    return setting === "skip"
      ? { _tag: "config", setting }
      : { _tag: "usage", message: "Usage: /edges config skip" };
  }
  if (action === "file") {
    const path = rest.join(" ");
    return path ? { _tag: "file", path } : { _tag: "usage", message: "Usage: /edges file <path>" };
  }
  const found = ACTIONS.find(([name]) => name === action)?.[0];
  return found && found !== "file" && found !== "config" ? { _tag: found } : { _tag: "usage", message: USAGE };
};
