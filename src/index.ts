// Imperative shell: talks to pi. File and path access go through Effect services.
import { NodeServices } from "@effect/platform-node";
import { NodeCrypto } from "@effect/platform-node";
import { Effect, Layer, ManagedRuntime, MutableHashMap, Option, Path, Schema } from "effect";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { makeCache } from "./cache.ts";
import { newEdges, report } from "./core.ts";
import { link } from "./link.ts";
import { isSource, loadProject, type Snapshot } from "./project.ts";

const Target = Schema.Struct({ path: Schema.String });
const Params = Schema.Struct({
  paths: Schema.Array(Schema.String).annotate({ description: "Files to analyze" }),
});

const isMutation = (tool: string) => tool === "edit" || tool === "write";

// The source file an edit or write call is about to touch, if any.
const target = (tool: string, input: unknown) =>
  Schema.decodeUnknownOption(Target)(input).pipe(
    Option.map((t) => t.path),
    Option.filter((path) => isMutation(tool) && isSource(path)),
  );

export default function (pi: ExtensionAPI) {
  const runtime = ManagedRuntime.make(Layer.mergeAll(NodeServices.layer, NodeCrypto.layerDigest));
  const factsIn = Effect.runSync(makeCache);

  const graphOf = Effect.fn("graphOf")(function* ({ files, packages }: Snapshot) {
    const path = yield* Path.Path;
    return link(files, (from, specifier) => path.resolve(path.dirname(from), specifier), packages);
  });
  // The project as it was before each in-flight edit, keyed by tool call.
  const baselines = MutableHashMap.empty<string, Snapshot>();

  pi.on("session_shutdown", () => runtime.dispose());

  // Warm the cache so the first edit or query does not pay for the whole repo.
  pi.on("session_start", (_event, ctx) => {
    runtime.runFork(loadProject(ctx.cwd, factsIn));
  });

  pi.on("tool_call", (event, ctx) =>
    runtime.runPromise(
      Effect.gen(function* () {
        const file = target(event.toolName, event.input);
        if (Option.isNone(file)) return;
        MutableHashMap.set(baselines, event.toolCallId, yield* loadProject(ctx.cwd, factsIn));
      }),
    ),
  );

  pi.on("tool_result", (event, ctx) =>
    runtime.runPromise(
      Effect.gen(function* () {
        const before = MutableHashMap.get(baselines, event.toolCallId);
        MutableHashMap.remove(baselines, event.toolCallId);
        const file = target(event.toolName, event.input);
        if (Option.isNone(before) || Option.isNone(file) || event.isError) return;
        const path = yield* Path.Path;
        const absolute = path.resolve(ctx.cwd, file.value);
        // Only the edited file can have changed, so only it is re-read.
        // A file the snapshot lacks is new or ignored: rescan so ignore rules decide.
        const after = before.value.files.has(absolute)
          ? { ...before.value, files: new Map(before.value.files).set(absolute, yield* factsIn(ctx.cwd, absolute)) }
          : yield* loadProject(ctx.cwd, factsIn);
        const old = yield* graphOf(before.value);
        // Compare every file: a change here can taint callers elsewhere.
        // Unresolved calls are too common to warn about on every edit.
        const added = [...(yield* graphOf(after))].flatMap(([name, edges]) => {
          const fresh = newEdges(old.get(name) ?? [], edges).filter((e) => e.category !== "unknown");
          return fresh.length ? [report(path.relative(ctx.cwd, name), fresh)] : [];
        });
        if (!added.length) return;
        const text = `New side effects introduced:\n${added.join("\n")}\nIf these sit inside business logic, move them to the caller and pass values in.`;
        return { content: [...event.content, { type: "text" as const, text }] };
      }).pipe(Effect.orElseSucceed(() => undefined)),
    ),
  );

  pi.registerTool({
    name: "find_edges",
    label: "Find edges",
    description: "List side effects per function in TypeScript/JavaScript files, including ones inherited through local calls, relative imports and workspace packages (shown as `name()` or `path#name()`). [unknown] marks calls that could not be resolved. Syntactic only: an unlisted function is not proven pure.",
    parameters: Schema.toJsonSchemaDocument(Params).schema,
    execute(_id, params, signal, _onUpdate, ctx) {
      const program = Effect.gen(function* () {
        const { paths } = yield* Schema.decodeUnknownEffect(Params)(params);
        const path = yield* Path.Path;
        const graph = yield* graphOf(yield* loadProject(ctx.cwd, factsIn));
        const lines = paths.map((file) => {
          const edges = graph.get(path.resolve(ctx.cwd, file));
          if (!edges) return `${file}: could not read, or ignored, or not a source file under the project`;
          const relative = edges.map((e) => ({ ...e, primitive: e.primitive.replace(`${ctx.cwd.replace(/\/$/, "")}/`, "") }));
          return edges.length ? report(file, relative) : `${file}: no effects found`;
        });
        return { content: [{ type: "text" as const, text: lines.join("\n") }], details: {} };
      });
      return runtime.runPromise(program, { signal });
    },
  });
}
