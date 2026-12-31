import test from "node:test";
import assert from "node:assert/strict";
import { parsePolicy } from "../src/approvals/approvalPolicy.js";
const policy = `---\narea: product\ndecision: routine_change\nbot_approvals: 2\neligible_positions: [product-manager, engineering-lead, devops-lead]\nallow_proposer_vote: false\nescalate_after: 30m\n---\n`;
test("parses supported policy frontmatter", () =>
  assert.deepEqual(parsePolicy(policy), {
    area: "product",
    decision: "routine_change",
    botApprovals: 2,
    eligiblePositions: ["product-manager", "engineering-lead", "devops-lead"],
    allowProposerVote: false,
    escalateAfterMs: 1800000,
  }));
test("rejects malformed, duplicate, unknown, and invalid fields", () => {
  for (const bad of [
    policy.replace("area: product", "area product"),
    policy.replace("area: product", "area: product\narea: product"),
    policy.replace("decision:", "human_override:"),
    policy.replace("allow_proposer_vote: false", "allow_proposer_vote: yes"),
    policy.replace("bot_approvals: 2", "bot_approvals: 0"),
    policy.replace("30m", "3x"),
    policy.replace("---\narea", "area"),
  ])
    assert.throws(() => parsePolicy(bad));
});
test("accepts Context date metadata", () =>
  assert.deepEqual(
    parsePolicy(policy.replace("30m", "30m\ncreated: 2026-12-14\nmodified: 2026-12-15")),
    parsePolicy(policy),
  ));
