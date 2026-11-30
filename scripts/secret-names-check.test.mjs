import { test } from "node:test";
import assert from "node:assert/strict";
import { secretGaps } from "./secret-names-check.mjs";

const allowlist = {
  required: ["CONVEX_DEPLOY_KEY", "SHARED_KEY"],
  optional: ["ROTATION_OUT_KEY"],
  onlyIn: { CONVEX_DEPLOY_KEY: ["staging", "production"] },
};
const reads = new Map([
  ["GITHUB_TOKEN", new Set(["ci.yml"])],
  ["GH_DATA_APP_ID", new Set(["deploy-mcp.yml"])],
  ["ROTATION_OUT_KEY", new Set(["deploy-convex.yml"])],
  ["SHARED_KEY", new Set(["deploy-convex.yml"])],
]);
const environments = ["staging", "production", "preview"];

test("a secret a workflow reads that nobody holds fails; GITHUB_TOKEN never does", () => {
  const held = { repo: new Set(["SHARED_KEY"]), environments: { staging: new Set(["CONVEX_DEPLOY_KEY"]), production: new Set(["CONVEX_DEPLOY_KEY"]) } };
  const gaps = secretGaps({ reads, allowlist, held, environments });
  assert.deepEqual(gaps.missing, [{ name: "GH_DATA_APP_ID", readBy: ["deploy-mcp.yml"] }]);
  assert.deepEqual(gaps.notices, [{ name: "ROTATION_OUT_KEY", readBy: ["deploy-convex.yml"] }]);
  assert.deepEqual(gaps.requiredMissing, []);
});

test("a required secret missing from one environment fails for that environment only", () => {
  const held = {
    repo: new Set(["GH_DATA_APP_ID"]),
    environments: { staging: new Set(["CONVEX_DEPLOY_KEY", "SHARED_KEY"]), production: new Set(["SHARED_KEY"]), preview: new Set(["SHARED_KEY"]) },
  };
  const gaps = secretGaps({ reads, allowlist, held, environments });
  assert.deepEqual(gaps.requiredMissing, [{ env: "production", name: "CONVEX_DEPLOY_KEY" }]);
  assert.deepEqual(gaps.missing, []);
});

test("a repository-level secret satisfies every environment", () => {
  const held = { repo: new Set(["CONVEX_DEPLOY_KEY", "SHARED_KEY", "GH_DATA_APP_ID", "ROTATION_OUT_KEY"]), environments: {} };
  assert.deepEqual(secretGaps({ reads, allowlist, held, environments }), { missing: [], requiredMissing: [], notices: [] });
});
