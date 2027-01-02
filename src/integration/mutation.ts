// What could a tool call have changed? Parsed once from its untyped input.
import * as Data from "effect/Data";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { asFilePath, type FilePath } from "../effects/edge.js";

export type Mutation = Data.TaggedEnum<{
  None: {};
  /** Only these files, so the index can be refreshed in place. */
  Files: { readonly paths: readonly [FilePath, ...FilePath[]] };
  /** Anything may have changed. */
  Project: {};
}>;
export const Mutation = Data.taggedEnum<Mutation>();

const WithCommand = Schema.decodeUnknownOption(Schema.Struct({ command: Schema.String }));
const WithPath = Schema.decodeUnknownOption(Schema.Struct({ path: Schema.String }));

// Plainly read-only single commands. Compound or redirected ones are watched.
const READ_ONLY = /^(?:pwd|ls|cat|head|tail|rg|grep|git\s+(?:status|diff|log|show|branch|ls-files))(?:\s+[^;&|<>]*)?\s*$/;
const WATCHED_FILE = /\.(?:[cm]?[tj]sx?|json|ya?ml)$/;

const fromShell = (input: unknown): Mutation =>
  Option.exists(WithCommand(input), ({ command }) => READ_ONLY.test(command.trim()))
    ? Mutation.None()
    : Mutation.Project();

const fromTool = (tool: string, input: unknown): Mutation => {
  const builtIn = tool === "edit" || tool === "write";
  return Option.match(WithPath(input), {
    onNone: () => builtIn ? Mutation.Project() : Mutation.None(),
    onSome: ({ path }) =>
      builtIn || WATCHED_FILE.test(path) ? Mutation.Files({ paths: [asFilePath(path)] }) : Mutation.None(),
  });
};

export const parseMutation = (tool: string, input: unknown): Mutation =>
  Match.value(tool).pipe(
    Match.when("bash", () => fromShell(input)),
    Match.when((name) => name === "powershell" || /patch/i.test(name), () => Mutation.Project()),
    Match.orElse((name) => fromTool(name, input)),
  );
