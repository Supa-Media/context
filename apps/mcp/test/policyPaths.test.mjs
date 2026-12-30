// Where an organization's policies live (`src/organization/policyPaths.js`): `organization/policies/` first, the old
// top-level `policies/` still read, and the new home winning when both hold the same policy.
import assert from "node:assert/strict";
import { test } from "node:test";
import { POLICIES_ROOT, policyPaths, policyRelOf, preferNewPolicies } from "../src/organization/policyPaths.js";

test("the new home is organization/policies, tried before the old policies/", () => {
  assert.equal(POLICIES_ROOT, "organization/policies");
  assert.deepEqual(policyPaths("company/mail.md"), ["organization/policies/company/mail.md", "policies/company/mail.md"]);
});

test("a path's place below either root, and nothing for anything else", () => {
  assert.equal(policyRelOf("organization/policies/company/mail.md"), "company/mail.md");
  assert.equal(policyRelOf("policies/company/mail.md"), "company/mail.md");
  for (const other of ["organization/positions/cto/about.md", "policies.md", "areas/policies/x.md", "organization/policies-old/x.md", null]) {
    assert.equal(policyRelOf(other), null, String(other));
  }
});

test("an old copy is dropped where the new home holds the same policy; others under either root are kept", () => {
  const paths = [
    "policies/company/mail.md",
    "organization/policies/company/mail.md",
    "policies/devops/routine_change.md",
    "areas/x.md",
  ];
  assert.deepEqual(preferNewPolicies(paths), ["organization/policies/company/mail.md", "policies/devops/routine_change.md"]);
});

test("the approval preview reads an area's policies from the new home, over an old copy", async () => {
  const { authorityPreview } = await import("../src/orient/authorityPreview.js");
  const note = (enforced) => `---\narea: finance\ndecision: release\nbot_approvals: ${enforced}\neligible_positions: [cfo]\nallow_proposer_vote: false\nescalate_after: 30m\n---\n`;
  const notes = { "organization/policies/finance/release.md": note(2), "policies/finance/release.md": note(1), "policies/finance/spend.md": note(1).replace("release", "spend") };
  const store = { env: { CONTEXT_AUTHORITY_PREVIEW: "on" }, get: async (path) => (path in notes ? { text: async () => notes[path] } : null) };
  const entries = Object.keys(notes).map((key) => ({ key }));
  const out = await authorityPreview(store, entries, "areas/finance", "areas");
  assert.match(out, /release — decision override \(organization\/policies\/finance\/release\.md\): 2 bot approvals/);
  assert.doesNotMatch(out, /\(policies\/finance\/release\.md\)/);
  assert.match(out, /spend — decision override \(policies\/finance\/spend\.md\)/);
});
