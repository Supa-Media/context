import { test } from "node:test";
import assert from "node:assert/strict";
import { secretGaps, workflowFacts } from "./secret-names-check.mjs";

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

test("a fallback-only read held as a variable passes; the same name held nowhere still fails (2026-12-05)", () => {
  const fallbackReads = new Map([["APP_ORIGIN", new Set(["deploy-convex.yml"])], ["SHARED_KEY", new Set(["deploy-convex.yml"])]]);
  const sources = [["deploy-convex.yml", "APP_ORIGIN: ${{ vars.APP_ORIGIN || secrets.APP_ORIGIN }}\nKEY: ${{ secrets.SHARED_KEY }}"]];
  const facts = workflowFacts(sources, fallbackReads);
  assert.deepEqual([...facts.fallbackOnly], ["APP_ORIGIN"]);
  const held = { repo: new Set(["SHARED_KEY", "CONVEX_DEPLOY_KEY"]), environments: {} };
  const asVariable = { repo: new Set(), environments: { production: new Set(["APP_ORIGIN"]) } };
  assert.deepEqual(secretGaps({ reads: fallbackReads, allowlist, held, heldVars: asVariable, facts, environments }).missing, []);
  const nowhere = secretGaps({ reads: fallbackReads, allowlist, held, facts, environments });
  assert.deepEqual(nowhere.missing, [{ name: "APP_ORIGIN", readBy: ["deploy-convex.yml"] }]);
});

test("a direct secrets.NAME read is not excused by a variable of that name", () => {
  const mixed = new Map([["APP_ORIGIN", new Set(["a.yml", "b.yml"])]]);
  const sources = [["a.yml", "X: ${{ vars.APP_ORIGIN || secrets.APP_ORIGIN }}"], ["b.yml", "X: ${{ secrets.APP_ORIGIN }}"]];
  const facts = workflowFacts(sources, mixed);
  const held = { repo: new Set(["SHARED_KEY", "CONVEX_DEPLOY_KEY"]), environments: {} };
  const heldVars = { repo: new Set(["APP_ORIGIN"]), environments: {} };
  assert.equal(secretGaps({ reads: mixed, allowlist, held, heldVars, facts, environments }).missing.length, 1);
});

test("worker-secrets ?NAME and !NAME and variables.optional names are notices, not failures", () => {
  const sources = [["deploy-mcp.yml", "node ../../scripts/worker-secrets.mjs GATEWAY_SECRET '?GH_DATA_APP_ID' '!META_DATA_APP_ID' \\\n"]];
  const r = new Map([["GH_DATA_APP_ID", new Set(["deploy-mcp.yml"])], ["META_DATA_APP_ID", new Set(["deploy-mcp.yml"])], ["GATEWAY_SECRET", new Set(["deploy-mcp.yml"])], ["AUTH_EMAIL_FROM", new Set(["deploy-convex.yml"])]]);
  const facts = workflowFacts(sources, r);
  const held = { repo: new Set(["SHARED_KEY", "CONVEX_DEPLOY_KEY"]), environments: {} };
  const gaps = secretGaps({ reads: r, allowlist: { ...allowlist, variables: { optional: ["AUTH_EMAIL_FROM"] } }, held, facts, environments });
  assert.deepEqual(gaps.missing.map((m) => m.name), ["GATEWAY_SECRET"]);
  assert.deepEqual(gaps.notices.map((m) => m.name), ["AUTH_EMAIL_FROM", "GH_DATA_APP_ID", "META_DATA_APP_ID"]);
});

test("a required variable missing from an environment fails for that environment", () => {
  const held = { repo: new Set(["CONVEX_DEPLOY_KEY", "SHARED_KEY", "GH_DATA_APP_ID", "ROTATION_OUT_KEY"]), environments: {} };
  const heldVars = { repo: new Set(), environments: { staging: new Set(["APP_ORIGIN"]), production: new Set(["APP_ORIGIN"]) } };
  const gaps = secretGaps({ reads, allowlist: { ...allowlist, variables: { required: ["APP_ORIGIN"] } }, held, heldVars, environments });
  assert.deepEqual(gaps.requiredMissing, [{ env: "preview", name: "APP_ORIGIN", variable: true }]);
});

test("a handSetIn name is still required where it is hand-set", () => {
  const cfg = { required: ["HAND_KEY"], handSetIn: { HAND_KEY: ["preview"] } };
  const held = { repo: new Set(), environments: { staging: new Set(["HAND_KEY"]), production: new Set(["HAND_KEY"]), preview: new Set() } };
  const gaps = secretGaps({ reads: new Map(), allowlist: cfg, held, environments });
  assert.deepEqual(gaps.requiredMissing, [{ env: "preview", name: "HAND_KEY" }]);
});
