import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { previewNamespacePlan } from "./preview-do-route.mjs";

const head = "a".repeat(40);
const repository = "Supa-Media/context";
const pull = { number: 801, state: "open", head: { sha: head, repo: { full_name: repository } }, base: { repo: { full_name: repository } } };

test("the current deployment only admits isolated previews, including ordinary changes", () => {
  const route = previewNamespacePlan({ pull, head, repository, classification: { isolated: false, matched: [] } });
  assert.equal(route.mode, "isolated");
});

test("the namespace plan does not admit a stale preview build", () => {
  const route = previewNamespacePlan({ pull, head: "b".repeat(40), repository, classification: { isolated: true } });
  assert.equal(route.mode, "skip");
});

test("deploy-preview.yml routes the open pull request using main's checked-out revision", () => {
  const workflow = readFileSync(new URL("../.github/workflows/deploy-preview.yml", import.meta.url), "utf8");
  const planning = workflow.split("      - name: Plan Durable Object isolation\n")[1]?.split("      - name:")[0];
  assert.ok(planning, "expected the isolation plan in the trusted resolve job");
  assert.ok(planning.includes('gh api "repos/$GITHUB_REPOSITORY/pulls/$PR"'));
  assert.ok(planning.includes('node scripts/preview-do-route.mjs "$(git rev-parse HEAD)" "$HEAD_SHA" "$GITHUB_REPOSITORY"'));
  assert.ok(planning.includes("steps.pr.outputs.has_pr == 'true'"));
});
