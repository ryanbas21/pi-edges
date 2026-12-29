/**
 * Contract for the GitHub Actions workflows.
 *
 * There is no "behaviour" test for workflow YAML, so these assertions pin the
 * security properties the release and CI changes are supposed to establish:
 *
 *   - the all-in-one changesets/action is gone (it mixes OIDC + PR permissions)
 *   - npm's OIDC token is granted ONLY to the publish job
 *   - the version job can write PRs but CANNOT mint OIDC tokens
 *   - pr-comment never runs for fork PRs on pull_request
 *   - no pull_request_target
 *   - publish runs only when select-mode says "publish"
 *   - version runs only when select-mode says "version"
 *
 * Run: node scripts/check-workflows.mjs <repo-root>
 *
 * Structural checks use the `yaml` devDependency; permission scopes use string
 * slices because they are security properties of the literal token grants,
 * not of the parsed tree's values.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";

const root = process.argv[2] ?? process.cwd();
const read = (relative) => readFileSync(join(root, relative), "utf8");
const failures = [];
function check(name, fn) {
  try {
    fn();
  } catch (error) {
    failures.push(`${name}: ${error.message}`);
  }
}

let ci = "";
let publish = "";
check("workflows exist", () => {
  ci = read(".github/workflows/ci.yaml");
  publish = read(".github/workflows/publish.yaml");
});
if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}

const ciIsPrComment = ci.includes("changesets/action/pr-comment@");
// The output wiring is still string-checked in the source, because it is an
// exact GitHub Actions expression reference rather than a structured value.
const statusJobSource = ci.slice(ci.indexOf("changeset-status:"));
// Parse once so the CI assertions below follow the YAML tree, not placement of
// human-facing comments. Comments must not be mistaken for job properties.
const ciDoc = parse(ci);
const publishDoc = parse(publish);
const prCommentJobDoc = ciDoc.jobs?.["changeset-status"];

check("publish uses no all-in-one changesets/action", () => {
  assert.equal(publish.includes("changesets/action@v"), false);
  assert.equal(publish.includes("changesets/action/version@"), true);
  assert.equal(publish.includes("changesets/action/publish@"), true);
  assert.equal(publish.includes("changesets/action/select-mode@"), true);
});
check("publish scopes OIDC to the publish job only", () => {
  const versionStart = publish.indexOf("  version:");
  const publishStart = publish.indexOf("  publish:");
  assert.ok(versionStart >= 0 && publishStart >= 0);
  const versionJob = publish.slice(versionStart, publishStart);
  assert.equal(versionJob.includes("id-token: write"), false);
  const publishJob = publish.slice(publishStart);
  assert.equal(publishJob.includes("id-token: write"), true);
  assert.equal(versionJob.includes("pull-requests: write"), true);
  assert.equal(publishJob.includes("pull-requests: write"), false);
  // Publish cannot begin until select-mode reports there is something to publish.
  assert.equal(publishJob.includes("needs.select-mode.outputs.mode"), true);
  assert.equal(versionJob.includes("needs.select-mode.outputs.mode"), true);
});
check("the publish job can write contents so it can tag releases", () => {
  assert.equal(publish.includes("contents: write"), true);
});
check("CI avoids pull_request_target", () => {
  // Trigger names, not references in explanatory comments.
  assert.equal(/\npull_request_target:/.test(ci), false);
  assert.equal(ci.includes("pull_request:"), true);
});
check("CI posts a changeset comment only for non-fork PRs", () => {
  assert.ok(ciIsPrComment);
  assert.ok(ci.includes("changesets/action/pr-status@"));
  assert.equal(typeof prCommentJobDoc.if, "string");
  assert.ok(prCommentJobDoc.if.includes("github.head_ref"));
  assert.ok(prCommentJobDoc.if.includes("head.repo.fork"));
  assert.equal(prCommentJobDoc.if.includes("pull_request_target"), false);
  assert.equal(prCommentJobDoc.permissions["pull-requests"], "write");
  assert.equal(prCommentJobDoc.permissions.contents, "read");
  assert.ok(statusJobSource.includes("steps.pr-status.outputs.comment-body"));
});
check("CI test job only gets the read-only default token", () => {
  // No job-level `permissions` override on test: it uses workflow defaults.
  assert.equal(ciDoc.jobs.test.permissions, undefined);
  assert.deepEqual(ciDoc.permissions, { contents: "read" });
  assert.ok(ciDoc.jobs.test.steps.some((s) => s.uses === "actions/checkout@v7"));
  assert.ok(
    ciDoc.jobs.test.steps.some((s) => s.with?.ref?.includes("pull_request.head.sha")),
  );
  assert.ok(ciDoc.jobs.test.steps.some((s) => s.run?.includes("pnpm test")));
  assert.ok(ciDoc.jobs.test.steps.some((s) => s.run?.includes("check-workflows.mjs")));
});

check("both workflow files parse as YAML with the required job graph", () => {
  assert.deepEqual(Object.keys(ciDoc.jobs).sort(), [
    "changeset-status",
    "test",
  ]);
  assert.deepEqual(Object.keys(publishDoc.jobs).sort(), [
    "publish",
    "select-mode",
    "version",
  ]);
  assert.equal(
    publishDoc.jobs.publish.if,
    "needs.select-mode.outputs.mode == 'publish'",
  );
  assert.equal(
    publishDoc.jobs.version.if,
    "needs.select-mode.outputs.mode == 'version'",
  );
  assert.equal(publishDoc.jobs.publish.needs, "select-mode");
  assert.equal(publishDoc.jobs.version.needs, "select-mode");
  // YAML 1.1 treats unquoted `on` as a boolean key; tolerate either spelling.
  const ciTriggers = ciDoc.on ?? ciDoc[true];
  assert.ok(ciTriggers.pull_request !== undefined);
  assert.ok(ciTriggers.push !== undefined);
});

if (failures.length) {
  console.error(`${failures.length} workflow-contract failure(s):`);
  for (const f of failures) console.error("  " + f);
  process.exit(1);
}
console.log("Workflow contract checks passed.");
