import { expect, test } from "vitest";
import { functionId, type FilePath, type FunctionId, type FunctionName } from "../src/effects/edge.js";

test("function identities preserve semantic fields without encoding structure in strings", () => {
  const identity = functionId("/project/a#b.ts", "load#remote");
  expect(identity).toEqual({ file: "/project/a#b.ts", fn: "load#remote" });
  expect(JSON.parse(JSON.stringify(identity))).toEqual({
    file: "/project/a#b.ts",
    fn: "load#remote",
  });
});

const filePath: FilePath = functionId("/project/a.ts", "run").file;
const functionName: FunctionName = functionId("/project/a.ts", "run").fn;
const identity: FunctionId = functionId(filePath, functionName);

// @ts-expect-error Raw paths must cross the identity constructor.
const invalidFile: FilePath = "/project/a.ts";
// @ts-expect-error A function name is not a file path.
const invalidIdentity: FunctionId = { file: functionName, fn: filePath };

void identity;
void invalidFile;
void invalidIdentity;
