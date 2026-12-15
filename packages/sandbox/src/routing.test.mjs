import test from "node:test";
import assert from "node:assert/strict";

import { resolvePreviewRoute } from "./routing.mjs";

const repository = "owner/project";
const headSha = "a".repeat(40);
const pull = {
  number: 42,
  state: "open",
  head: { sha: headSha, repo: { full_name: repository } },
  base: { repo: { full_name: repository } },
};
const classification = { isolated: false, reason: "asset-only change", matched: [] };
const request = { pull, headSha, repository, classification };
const sharedAttestation = {
  target: "disposable-preview-pool",
  repository,
  pullRequest: pull.number,
  headSha,
  isolationVerified: true,
};

test("only an open same-repository pull request at the build SHA can route", () => {
  assert.equal(resolvePreviewRoute({ ...request, pull: null }).mode, "skip");
  assert.equal(resolvePreviewRoute({ ...request, headSha: "b".repeat(40) }).mode, "skip");
  assert.equal(resolvePreviewRoute({ ...request, pull: { ...pull, state: "closed" } }).mode, "skip");
  assert.equal(resolvePreviewRoute({ ...request, pull: { ...pull, head: { ...pull.head, repo: { full_name: "fork/project" } } } }).mode, "skip");
});

test("missing verification and unknown classification use isolation", () => {
  assert.equal(resolvePreviewRoute(request).mode, "isolated");
  assert.equal(resolvePreviewRoute({ ...request, classification: null, sharedAttestation }).mode, "isolated");
});

test("isolated changes and explicitly requested isolation use isolation", () => {
  assert.equal(resolvePreviewRoute({ ...request, sharedAttestation, isolatedRequested: true }).mode, "isolated");
  assert.equal(resolvePreviewRoute({
    ...request, sharedAttestation, classification: { ...classification, isolated: true },
  }).mode, "isolated");
});

test("shared routing requires a verified disposable pool attested for this exact PR head", () => {
  assert.equal(resolvePreviewRoute({ ...request, sharedAttestation }).mode, "shared");
  for (const invalid of [
    { target: "staging" }, { repository: "other/project" }, { pullRequest: 43 },
    { headSha: "b".repeat(40) }, { isolationVerified: false },
  ]) {
    assert.equal(resolvePreviewRoute({
      ...request, sharedAttestation: { ...sharedAttestation, ...invalid },
    }).mode, "isolated");
  }
});
