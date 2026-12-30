import assert from "node:assert/strict";
import { test } from "node:test";
import { loadDecisionPolicy } from "../src/approvals/decisionPolicy.js";

const newHome = "organization/policies/engineering/ship.md";
const override = "policies/engineering/ship.md";
const fallback = "policies.md";
const policyMarkdown = `---
area: engineering
decision: ship
bot_approvals: 2
eligible_positions: [a, b]
allow_proposer_vote: false
escalate_after: 1h
---
`;
const found = (path, text = policyMarkdown) => ({
  path,
  found: true,
  key: "notes/policy.md",
  body: { text, meta: { key: "notes/policy.md", etag: "v1" } },
});
const missing = { path: override, found: false, absent: true };

function fixture(exact, { home = "object", behind = false, atNew = { path: newHome, found: false, absent: true } } = {}) {
  const calls = [];
  const reader = { userId: "human", scope: "team" };
  const client = {
    state: async () => ({ home }),
    rows: {
      lookup: async (request) => {
        const [path] = request.paths;
        calls.push(path);
        assert.deepEqual(request, { ...reader, paths: [path], withBody: true });
        const row = path === newHome ? atNew : path === override ? exact : found(fallback);
        if (row instanceof Error) throw row;
        return { rows: [row], behind, accessVersion: 1 };
      },
    },
  };
  return {
    calls,
    load: (extra = {}) => loadDecisionPolicy({ client, reader, area: "engineering", decision: "ship", ...extra }),
  };
}

test("pins the exact path and object body version", async () => {
  const { calls, load } = fixture(found(override));
  const policyRevision = JSON.stringify([override, "v1"]);
  assert.deepEqual(await load({ policyRevision }), { path: override, policyRevision, policyMarkdown });
  assert.deepEqual(calls, [newHome, override]);
  await assert.rejects(load({ policyRevision: JSON.stringify([fallback, "v1"]) }), /stale/);
  await assert.rejects(load({ policyRevision: JSON.stringify([override, "v0"]) }), /stale/);
});

test("falls back only for an authoritative absence", async () => {
  const { calls, load } = fixture(missing);
  assert.equal((await load()).path, fallback);
  assert.deepEqual(calls, [newHome, override, fallback]);
});

test("organization/policies is read first and wins over the old policies/ folder", async () => {
  const { calls, load } = fixture(found(override), { atNew: found(newHome) });
  const answer = await load();
  assert.equal(answer.path, newHome);
  assert.deepEqual(calls, [newHome]);
});

test("a decision opened before its policy moved keeps its revision, unless the policy changed", async () => {
  const { load } = fixture(missing, { atNew: found(newHome) });
  const before = JSON.stringify([override, "v1"]);
  assert.equal((await load({ policyRevision: before })).path, newHome);
  await assert.rejects(load({ policyRevision: JSON.stringify([override, "v0"]) }), /stale/);
  await assert.rejects(load({ policyRevision: JSON.stringify(["policies/other/ship.md", "v1"]) }), /stale/);
  await assert.rejects(load({ policyRevision: JSON.stringify([fallback, "v1"]) }), /stale/);
});

test("blocks hidden, unreadable, misaddressed, invalid and behind overrides", async () => {
  for (const [row, options] of [
    [{ path: override, found: false }],
    [{ ...missing, texHome: "person:human" }],
    [{ path: override, found: true }],
    [found(fallback)],
    [found(override, "bad")],
    [found(override, policyMarkdown.replace("decision: ship", "decision: test"))],
    [new Error("unavailable")],
    [missing, { behind: true }],
  ]) {
    const { calls, load } = fixture(row, options);
    await assert.rejects(load(), /policy/i);
    assert.deepEqual(calls, options?.behind ? [newHome] : [newHome, override]);
  }
});

test("rejects an untrusted reader, non-object homes and invalid slugs before lookup", async () => {
  const { calls, load } = fixture(missing);
  await assert.rejects(load({ reader: { scope: "team" } }), /policy/i);
  await assert.rejects(load({ area: "../engineering" }), /policy/i);
  assert.deepEqual(calls, []);
  const legacy = fixture(missing, { home: "dual" });
  await assert.rejects(legacy.load(), /policy/i);
  assert.deepEqual(legacy.calls, []);
});

test("only explicit guidance on an accessible pinned revision is quoted", async () => {
  const text = policyMarkdown + "## Guidance\r\nCheck evidence.\r\n## Other\r\nNot included.";
  const { load } = fixture(found(override, text));
  const revision = JSON.stringify([override, "v1"]);
  const result = await load({ policyRevision: revision });
  assert.deepEqual(result.guidance, { path: override, text: "Check evidence." });
  await assert.rejects(load({ policyRevision: "old" }), /stale/);
  assert.equal((await fixture(found(override, policyMarkdown + "## Guidance\n\n# Other")).load()).guidance, undefined);
  assert.equal((await fixture(missing).load()).guidance, undefined);
});
