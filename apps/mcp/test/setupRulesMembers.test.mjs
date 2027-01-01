// Tex's setup read in a pinned workspace whose `team` is still written as the old Members position (base private plus
// the built-in `members` grant, `apps/convex/functions/nodesAccess.ts` `positionOf`): a member holds those rows'
// tokens, so the setup read, a member reading at `team` with no names, sees them as `team` (t_t3le, 2026-12-09: every
// preview setup read missed with step "hidden").
//
// Sabotage: drop `asMember` in `setupRules.js` → the first test fails; drop the `setupRead` branch in `serve.js`
// `judgeFor` → the lookup test fails; count any grantee kind in `membersTokensOf` →
// the ATTACK test fails; match a folder by its first letters (`under`), or drop the
// rules beneath a setup folder → "only the setup folders" fails.
import { test } from "node:test";
import assert from "node:assert/strict";

import { membersTokensOf, setupHeldRules } from "../src/workspaceStore/setupRules.js";
import { canSee, PrivacyOverrides } from "../src/privacy/engine.js";

const sees = (rules, path) => {
  const overrides = new PrivacyOverrides();
  for (const note of rules.notes) overrides.set(note.path, note.visibility);
  return canSee(path, "team", rules.folders.map((folder) => ({ prefix: folder.prefix, vis: folder.visibility })), overrides);
};

const MEMBER = {
  accessVersion: 7,
  folders: [{ prefix: "ai/production", visibility: "@#folder-1" }],
  notes: [
    { path: "ai/production/texting-assistant.md", visibility: "@#note-1" },
    { path: "ai/production/held.md", visibility: "@#note-2" },
    { path: "staff/plan.md", visibility: "@#note-3" },
  ],
};
const JUDGED = [
  { path: "ai/production", noteId: "folder-1", kind: "folder", base: "private", grantees: [{ kind: "members", id: "members", role: "view" }] },
  { path: "ai/production/texting-assistant.md", noteId: "note-1", kind: "file", base: "private", grantees: [{ kind: "members", id: "members", role: "view" }] },
  { path: "ai/production/held.md", noteId: "note-2", kind: "file", base: "private", grantees: [{ kind: "user", id: "user_1", role: "view" }] },
  { path: "staff/plan.md", noteId: "note-3", kind: "file", base: "private", grantees: [{ kind: "members", id: "members", role: "view" }] },
];

test("a setup row granted to the members reads as team through the setup door", () => {
  const rules = setupHeldRules(MEMBER, membersTokensOf(JUDGED));
  assert.equal(sees(rules, "ai/production/texting-assistant.md"), true);
  assert.equal(sees(rules, "ai/production/skills/onboarding.md"), true, "under the folder granted to the members");
  assert.equal(sees(setupHeldRules(MEMBER), "ai/production/texting-assistant.md"), false, "without the tokens it stayed hidden, as on previews");
});

test("ATTACK: a row granted to one person, or a members row outside the setup folders, opens nothing", () => {
  const tokens = membersTokensOf(JUDGED);
  assert.deepEqual([...tokens].sort(), ["@#folder-1", "@#note-1"]);
  const rules = setupHeldRules(MEMBER, tokens);
  assert.equal(sees(rules, "ai/production/held.md"), false, "a note shared with one person stays theirs");
  assert.equal(sees(rules, "staff/plan.md"), false, "outside the setup folders nothing is opened");
  assert.deepEqual(membersTokensOf(null), new Set());
});

test("a setup-door lookup in the object is judged by the setup rules, not by who is a member there", async () => {
  const { judgeFor } = await import("../src/workspaceStore/serve.js");
  const rows = { rules: (audience) => (audience === "member" ? MEMBER : null) };
  const members = { home: () => "object", member: () => null };
  const access = { judged: () => JUDGED };
  const row = (path) => ({ path });
  const person = { scope: "team", groups: [], audience: "member", userId: "user_not_member" };
  assert.equal(judgeFor(rows, person, members, access).sees(row("ai/production/texting-assistant.md")), false, "as the person: absent, as previews logged");
  const door = judgeFor(rows, { ...person, setupRead: true }, members, access);
  assert.equal(door.sees(row("ai/production/texting-assistant.md")), true);
  assert.equal(door.sees(row("ai/production/held.md")), false, "a note shared with one person stays theirs");
  assert.equal(door.sees(row("staff/plan.md")), false, "nothing outside the setup folders");
  assert.throws(() => judgeFor(rows, { ...person, setupRead: true, groups: ["@#note-2"] }, members, access), /setup read/);
  assert.throws(() => judgeFor(rows, { ...person, setupRead: true, scope: "private" }, members, access), /setup read/);
});

test("only the setup folders are read, each as a member reads it, with what is closed beneath it", () => {
  const rules = setupHeldRules({
    accessVersion: 3,
    etag: "e.1",
    folders: [
      { prefix: "ai", visibility: "team" },
      { prefix: "ai/agentsx", visibility: "team" },
      { prefix: "ai/productionx", visibility: "team" },
      { prefix: "ai/agents/helpers", visibility: "private" },
      { prefix: "staff", visibility: "team" },
    ],
    notes: [
      { path: "ai/production/closed.md", visibility: "private" },
      { path: "ai/agentsx/leak.md", visibility: "team" },
    ],
  });
  const read = ["ai/production/texting-assistant.md", "ai/production/closed.md", "ai/agents/helper.md", "ai/agents/helpers/one.md", "ai/agentsx/leak.md", "ai/agentsx/other.md", "ai/productionx/leak.md", "ai/other.md", "staff/secret.md", "top.md"].filter((path) => sees(rules, path));
  assert.deepEqual(read, ["ai/production/texting-assistant.md", "ai/agents/helper.md"]);
  assert.deepEqual([rules.accessVersion, rules.etag], [3, "e.1"]);
});
