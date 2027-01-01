// A row a group chat holds only to view is read by it and never changed: the workspace object, which alone renders a
// chat's rules (`src/workspaceStore/chatRules.js`), names it in the rules' `readOnly`, and the store refuses the change
// (`src/store/readOnlyRows.js`). Every value is fake.
//
// Sabotage: leave `readOnly` out of `chatRulesFrom` → every test here fails; drop `viewOnlyRefusal` from either move in
// `tools/moves/objectMove.js` → the last one fails.
import { test } from "node:test";
import assert from "node:assert/strict";

import { chatRulesFrom, chatTokens } from "../src/workspaceStore/chatRules.js";
import { readOnlyAt } from "../src/store/readOnlyRows.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { startObjectMove, startObjectMoveBatch } from "../src/tools/moves/objectMove.js";

const GUEST = {
  accessVersion: 4,
  folders: [
    { prefix: "home", visibility: "@#home" },
    { prefix: "guides", visibility: "@#guides" },
    { prefix: "guides/drafts", visibility: "@#drafts" },
    { prefix: "staff", visibility: "@#staff" },
  ],
  notes: [
    { path: "home/fixed.md", visibility: "@#fixed" },
    { path: "guides/open.md", visibility: "@#open" },
    { path: "staff/own.md", visibility: "private" },
  ],
};
// Names as a grant holds them: an edit grant carries both, with or without the `@`.
const NAMES = ["#home", "#home!edit", "@#guides", "#drafts", "#drafts!edit", "#fixed", "#open", "#open!edit"];

test("the rules name what the chat holds only to view", () => {
  const rules = chatRulesFrom(GUEST, chatTokens(NAMES));
  assert.deepEqual(rules.readOnly, { folders: ["guides"], notes: ["home/fixed.md"] });
  assert.equal(rules.folders.find(({ prefix }) => prefix === "guides").visibility, "team", "still read");
  assert.equal(rules.folders.find(({ prefix }) => prefix === "staff").visibility, "private", "what it does not hold is closed, not view-only");
});

test("the nearest setting decides what it may change", () => {
  const rules = chatRulesFrom(GUEST, chatTokens(NAMES));
  const closed = ["home/fixed.md", "guides/a.md", "Guides/A.md", "guides/b.md", "guides"];
  const open = ["home/a.md", "guides/drafts/a.md", "guides/open.md"];
  assert.deepEqual([...closed, ...open].filter((path) => readOnlyAt(rules, path)), closed);
});

test("a move or an archive of one is refused before the workspace object, which judges the person, is asked", async () => {
  const asked = [];
  const base = { capabilities: {}, get: async () => null, head: async () => null, put: async () => assert.fail("put"), delete: async () => assert.fail("delete"), list: async () => ({ objects: [], truncated: false }) };
  const store = withPrivacyAuthority(base, { rules: { etag: "e.4", ...chatRulesFrom(GUEST, chatTokens(NAMES)) } }, { names: new Set() });
  const write = { move: async (body) => (asked.push(body), { ok: false, code: "MISSING" }), moveMany: async (body) => (asked.push(body), { ok: false, code: "MISSING" }) };
  store.objectReading = { client: { write }, home: "object", canWrite: true, workspaceId: "ws_one", scope: "team", names: new Set(), userId: "user_1" };
  const how = { kind: "note", action: "move_note", privacy: { rules: [], overrides: new Map() } };
  const refused = [
    await startObjectMove(store, "team", "guides/a.md", "home/a.md", "e", how),
    await startObjectMove(store, "team", "home/a.md", "guides/a.md", "e", how),
    await startObjectMove(store, "team", "guides/a.md", null, "e", { ...how, archive: { root: "archive", roots: ["archive"] } }),
    // It holds `home` to edit, and `home/fixed.md` beneath it only to view.
    await startObjectMove(store, "team", "home", "guides/drafts/home", undefined, { ...how, kind: "folder" }),
    await startObjectMoveBatch(store, "team", [{ source: "home/a.md", destination: "home/b.md" }, { source: "guides/a.md", destination: "home/c.md" }], how),
  ];
  for (const answer of refused) assert.match(answer?.content?.[0]?.text ?? "", /to view only/);
  assert.deepEqual(asked, []);
  await startObjectMove(store, "team", "home/a.md", "home/b.md", "e", how);
  assert.equal(asked.length, 1, "its own are still moved");
});
