#!/usr/bin/env node
import { NodeCrypto, NodeServices } from "@effect/platform-node";
import { Layer, ManagedRuntime } from "effect";
import { Command } from "effect/cli";
import { cliCommand } from "./cli.js";
import { EdgeProject } from "./service.js";

const runtime = ManagedRuntime.make(
  EdgeProject.layer.pipe(Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layerDigest))),
);
const program = Command.runWith(cliCommand, { version: "0.0.0" })(process.argv.slice(2));

try {
  await runtime.runPromise(program);
} catch (error) {
  console.error(`[pi-edges] ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 2;
} finally {
  await runtime.dispose();
}
