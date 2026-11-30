/**
 * A READER JUDGED BY SOMEBODY ELSE'S RULES IS LISTED ONLY WHAT ITS OWN NAMES SEE (P-8, F1; Patrick, 2026-11-30).
 *
 * A group chat reading its asker's own personal workspace reads as a guest (`READS_AS_GUEST`), and so does a pin
 * reader. Three answers list paths, folders or rules by the members' rules rather than the reader's:
 *
 *  - `list_changes` shows a record whose `team_visible` was decided for the members;
 *  - `scope_info` (and `orient about: access`) lists the team folder defaults and private overrides;
 *  - orient's chaos score names folders and their sizes.
 *
 * For such a reader each path is judged with its own names, or nothing is listed. A member is told what it was.
 *
 * ## Sabotage record (run by hand; each must fail a test here)
 *
 *   drop the `judged` check in `activity/changes.js`        -> "list_changes shows a guest ..." fails
 *   drop the `judged` filter in `privacy/scopeInfo.js`      -> "scope_info lists a guest ..." fails
 *   drop the early return in `chaos/orient.js` chaosSection -> "orient's chaos score ..." fails
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { AUDIT_PREFIX } from "../../../packages/shared/src/storageLayout.cjs";
import { toolListChanges } from "../src/activity/changes.js";
import { chaosSection } from "../src/chaos/orient.js";
import { scopeInfoText } from "../src/privacy/scopeInfo.js";
import { READER_NAMES, READS_AS_CHAT, READS_AS_GUEST, readsByOtherRulesOf } from "../src/privacy/engine.js";
import { createBucket } from "./agentActivityFixtures.mjs";

const RULES = [
  { prefix: "2-areas/health", vis: "team" },
  { prefix: "2-areas/health/diary", vis: "private" },
];

function rulesFor(names) {
  const rules = RULES.map((rule) => ({ ...rule }));
  rules[READER_NAMES] = new Set(names);
  return rules;
}

function auditStore() {
  const bucket = createBucket();
  bucket.seed(`${AUDIT_PREFIX}2026-11-30T06-00-00Z-a.json`, JSON.stringify({ at: "2026-11-30T06:00:00Z", action: "update_note", paths: ["2-areas/health/plan.md"], details: { team_visible: true } }));
  return bucket;
}

test("readsByOtherRulesOf: a guest or a guest chat, never a member", () => {
  assert.equal(readsByOtherRulesOf(rulesFor([READS_AS_GUEST])), true);
  assert.equal(readsByOtherRulesOf(rulesFor([READS_AS_CHAT])), true);
  assert.equal(readsByOtherRulesOf(rulesFor(["@ada"])), false);
  assert.equal(readsByOtherRulesOf(RULES), false, "rules nobody tagged are a member's");
});

test("list_changes shows a guest no record its own names can't see, and a member what it did", async () => {
  const store = auditStore();
  const guest = await toolListChanges(store, "team", rulesFor([READS_AS_GUEST]), new Map(), 20);
  assert.doesNotMatch(JSON.stringify(guest), /health/, "a team record of the asker's own workspace is not listed to the group");
  const member = await toolListChanges(store, "team", rulesFor(["@ada"]), new Map(), 20);
  assert.match(JSON.stringify(member), /2-areas\/health\/plan\.md/);
});

test("scope_info lists a guest no folder its names can't see, and none of the private ones", () => {
  const guest = scopeInfoText("team", rulesFor([READS_AS_GUEST]));
  assert.doesNotMatch(guest, /health/);
  assert.match(guest, /Team-writable folder defaults:\n- \(none\)/);
  const member = scopeInfoText("team", rulesFor(["@ada"]));
  assert.match(member, /- 2-areas\/health/);
});

test("orient's chaos score names no folder to a guest or a guest chat", async () => {
  const keys = Array.from({ length: 12 }, (_, i) => `2-areas/health/note-${i}.md`);
  const store = { treeKeys: async () => keys, treeFacts: async () => ({ served: true, chaos: { extras: [], weekAgo: null } }) };
  for (const name of [READS_AS_GUEST, READS_AS_CHAT]) {
    assert.equal(await chaosSection(store, "team", rulesFor([name]), new Map()), null, name);
  }
  assert.match(String(await chaosSection(store, "team", rulesFor(["@ada"]), new Map())), /Chaos \d+ of 100/, "a member still gets the score");
});
