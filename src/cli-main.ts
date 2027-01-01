#!/usr/bin/env node
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Cause, Effect, Exit, Layer, ManagedRuntime } from "effect";
import { Command } from "effect/cli";
import { cliCommand } from "./integration/cli.js";
import { loggerLayer } from "./integration/logger.js";
import { EdgeProject } from "./project/service.js";\nimport manifest from "../package.json" with { type: "json" };

const shown = new Set<string>();
// Warnings go to stderr: stdout carries reports and `graph > file.mmd`.
const runtime = ManagedRuntime.make(
  EdgeProject.layer.pipe(Layer.provideMerge(Layer.mergeAll(
    NodeServices.layer,
    NodeCrypto.layerDigest,
    loggerLayer((message) => {
      if (!shown.has(message)) process.stderr.write(`${message}\n`);
      shown.add(message);
    }),
  ))),
);
const program = Command.runWith(cliCommand, { version: manifest.version })(process.argv.slice(2)).pipe(
  Effect.catchCause((cause) =>
    Effect.logError(`[pi-edges] ${String(Cause.squash(cause))}`).pipe(
      Effect.andThen(Effect.sync(() => { process.exitCode = 2; })),
    ),
  ),
);

const exit = await runtime.runPromiseExit(program);
if (Exit.isFailure(exit)) process.exitCode = 2;
await runtime.dispose();
