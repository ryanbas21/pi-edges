// What could a tool call have changed? Parsed once from its untyped input.
import { Option, Schema } from "effect";

export type Mutation =
  | { _tag: "None" }
  /** Only these files, so the index can be refreshed in place. */
  | { _tag: "Files"; paths: readonly [string, ...string[]] }
  /** Anything may have changed. */
  | { _tag: "Project" };

const WithCommand = Schema.decodeUnknownOption(Schema.Struct({ command: Schema.String }));
const WithPath = Schema.decodeUnknownOption(Schema.Struct({ path: Schema.String }));

// Plainly read-only single commands. Compound or redirected ones are watched.
const READ_ONLY = /^(?:pwd|ls|cat|head|tail|rg|grep|git\s+(?:status|diff|log|show|branch|ls-files))(?:\s+[^;&|<>]*)?\s*$/;
const WATCHED_FILE = /\.(?:[cm]?[tj]sx?|json|ya?ml)$/;

export const parseMutation = (tool: string, input: unknown): Mutation => {
  if (tool === "bash") {
    const readOnly = Option.exists(WithCommand(input), ({ command }) => READ_ONLY.test(command.trim()));
    return readOnly ? { _tag: "None" } : { _tag: "Project" };
  }
  if (tool === "powershell" || /patch/i.test(tool)) return { _tag: "Project" };
  const builtIn = tool === "edit" || tool === "write";
  return Option.match(WithPath(input), {
    onNone: (): Mutation => builtIn ? { _tag: "Project" } : { _tag: "None" },
    onSome: ({ path }): Mutation =>
      builtIn || WATCHED_FILE.test(path) ? { _tag: "Files", paths: [path] } : { _tag: "None" },
  });
};
