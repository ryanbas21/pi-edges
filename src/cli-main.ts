#!/usr/bin/env node
import { NodeCrypto, NodeServices } from "@effect/platform-node";
import { Effect, Layer, ManagedRuntime } from "effect";
import { Command } from "effect/cli";
import { cliCommand } from "./cli.js";

const runtime = ManagedRuntime.make(Layer.mergeAll(NodeServices.layer, NodeCrypto.layerDigest));
const program = Command.runWith(cliCommand, { version: "0.0.0" })(process.argv.slice(2));

try {
  await runtime.runPromise(program);
} catch (error) {
  console.error(`[pi-edges] ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 2;
} finally {
  await runtime.dispose();
}
