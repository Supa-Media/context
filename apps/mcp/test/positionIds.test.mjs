import assert from "node:assert/strict";
import { test } from "node:test";
import { canonicalPositionIds, positionByIdOrAlias, positionNumber } from "../src/organization/positionIds.js";
import { organizationFiles } from "../src/organization/organizationFiles.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { authorityNoteFolders } from "./authorityPositionNotes.mjs";

test("pos numbers are positive and canonical", () => {
  assert.equal(positionNumber("pos-17"), "pos-17");
  assert.equal(positionNumber(" POS-17 "), "pos-17");
  assert.equal(positionNumber(17), "pos-17");
  assert.equal(positionNumber("17"), "pos-17");
  for (const bad of ["pos-0", "pos-017", "pos-", "cto", "pos-1x", null, -3, "pos-1234567890"]) assert.equal(positionNumber(bad), null);
});

test("an alias resolves to the permanent ID, and a collision is reported", () => {
  const ids = canonicalPositionIds([{ id: "pos-1", aliases: ["cto"] }, { id: "ceo" }]);
  assert.equal(ids.collisions, false);
  assert.equal(ids.of("cto"), "pos-1");
  assert.equal(ids.of("ceo"), "ceo");
  assert.equal(ids.of(null), null);
  assert.equal(canonicalPositionIds([{ id: "pos-1", aliases: ["ceo"] }, { id: "ceo" }]).collisions, true);
  assert.equal(canonicalPositionIds([{ id: "pos-1", aliases: ["x"] }, { id: "pos-2", aliases: ["x"] }]).collisions, true);
  assert.equal(positionByIdOrAlias([{ id: "pos-1", aliases: ["cto"] }], "cto").id, "pos-1");
  assert.equal(positionByIdOrAlias([{ id: "pos-1" }], "cto"), null);
});

// Invented positions only.
function notesStore(files, env) {
  const notes = new Map(Object.entries(files).map(([key, text]) => [key, { etag: "e1", size: text.length, text: async () => text }]));
  return withPrivacyAuthority({
    env,
    list: async ({ prefix = "" } = {}) => ({ objects: [...notes].filter(([k]) => k.startsWith(prefix)).map(([key, { etag, size }]) => ({ key, etag, size })), truncated: false }),
    treeManifest: async ({ folder = "" } = {}) => ({ served: true, entries: [...notes.keys()].filter((p) => !folder || p.startsWith(folder + "/")).map((path) => ({ path })), cursor: null }),
    head: async (key) => notes.get(key) ?? null,
    get: async (key) => notes.get(key) ?? null,
  }, { rules: { etag: "acl", accessVersion: 1, folders: authorityNoteFolders, notes: [] } });
}
const session = { workspaceId: "w", workspaceSlug: "team", role: "owner", scope: "team", scopes: ["context:read", "context:write"] };
const files = {
  "organization/positions/chief.md": "---\nkind: human\nactor: ada\npos: pos-1\n---\n",
  "organization/positions/cto.md": "---\nkind: bot\nactor: quill\npos: pos-17\nreports_to: chief\n---\n",
  "organization/positions/designer.md": "---\nkind: bot\nactor: pip\nreports_to: pos-17\n---\n",
  "areas/build/about.md": "---\nposition: cto\n---\n",
};

test("under CONTEXT_ORG_CORE a numbered position's ID is its pos; its slug stays an alias", async () => {
  const { positions, issues } = await organizationFiles({ store: notesStore(files, { CONTEXT_ORG_CORE: "@team" }), session });
  assert.deepEqual(issues, []);
  const cto = positions.find((p) => p.id === "pos-17");
  assert.deepEqual(cto.aliases, ["cto"]);
  assert.equal(cto.parent, "pos-1");
  assert.deepEqual(cto.areas, ["build"]);
  assert.equal(positions.find((p) => p.id === "designer").parent, "pos-17");
});

test("off, pos is ignored and today's slug IDs stand", async () => {
  const { positions, issues } = await organizationFiles({ store: notesStore(files, {}), session });
  assert.deepEqual(issues, []);
  assert.deepEqual(positions.map((p) => p.id), ["chief", "cto", "designer"]);
  assert.equal(positions.find((p) => p.id === "cto").aliases, undefined);
});

test("a bad or duplicate pos, or an alias taking another position's ID, marks the chart unusable", async () => {
  const env = { CONTEXT_ORG_CORE: "on" };
  const bad = { ...files, "organization/positions/cto.md": "---\nkind: bot\nactor: quill\npos: seventeen\n---\n" };
  assert.match((await organizationFiles({ store: notesStore(bad, env), session })).issues.join(), /invalid pos/);
  const dup = { ...files, "organization/positions/designer.md": "---\nkind: bot\nactor: pip\npos: pos-17\n---\n" };
  assert.match((await organizationFiles({ store: notesStore(dup, env), session })).issues.join(), /duplicate IDs/);
  const taken = { ...files, "organization/positions/designer.md": "---\nid: cto\nkind: bot\nactor: pip\n---\n" };
  assert.match((await organizationFiles({ store: notesStore(taken, env), session })).issues.join(), /collide/);
});
