// A project may only be given to somebody with a mailbox (`src/projects/assigneeInbox.js`, SUPA-473) (Seyi, 2026-12-26).
// Fake values only.
//
// Sabotage: return null from `newAssignee` → "a new holder" and "the write tool" fail; drop its comparison with
// `previous` → "one it already had" fails; drop the `noInboxProblem` call from `tools/notes/write.js` → "the write tool" fails.
import test from "node:test";
import assert from "node:assert/strict";
import { newAssignee, noInboxProblem } from "../src/projects/assigneeInbox.js";
import { toolWriteNote } from "../src/tools/notes/write.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

const PATH = "projects/demo/about.md";
const page = (assignee, more = "status: in progress") => `---\ntitle: Demo\n${assignee === null ? "" : `assignee: ${assignee}\n`}${more}\n---\n# Demo\n`;
const lifecycleUnreached = async (names) => names.filter((name) => ["Outside Driver", "ghost"].includes(name));
const store = { objectBots: { lifecycleUnreached } };

test("only a new or changed holder of an open project is looked at", () => {
  assert.equal(newAssignee(PATH, page("Wren"), page('"Outside Driver"')), "Outside Driver");
  assert.equal(newAssignee(PATH, null, page("Wren (until Monday)")), "Wren");
  assert.equal(newAssignee(PATH, page("ghost"), page("ghost", "status: verifying")), null, "one it already had");
  for (const nobody of [null, "", "unassigned", "none"]) assert.equal(newAssignee(PATH, page("Wren"), page(nobody)), null, String(nobody));
  assert.equal(newAssignee(PATH, page("Wren"), page("ghost", "status: done")), null, "finished");
  assert.equal(newAssignee("resources/how-to.md", null, page("ghost")), null, "no project");
  assert.equal(newAssignee("areas/shop/demo.md", null, page("ghost", "id: DEMO-4")), "ghost", "a project wherever it sits");
  assert.equal(newAssignee(PATH, null, "# Demo\n\nassignee: ghost\n"), null, "in the text, not the front matter");
});

test("a new holder no mail reaches is refused, and nothing is where that can't be told", async () => {
  assert.match(await noInboxProblem(store, PATH, page("Wren"), page("Outside Driver")), /nothing was written: assignee Outside Driver has no mailbox here/);
  assert.equal(await noInboxProblem(store, PATH, page("ghost"), page("Wren")), null);
  assert.equal(await noInboxProblem({}, PATH, null, page("ghost")), null);
  assert.equal(await noInboxProblem({ objectBots: { lifecycleUnreached: async () => null } }, PATH, null, page("ghost")), null);
});

test("the write tool refuses the save and writes nothing; one with a mailbox saves", async () => {
  const base = createMemoryStore();
  const served = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "projects", visibility: "team" }], notes: [] },
    async setAccess(change) {
      return { ok: true, version: (change.expectedVersion ?? 1) + 1 };
    },
  });
  served.actor = { workspaceId: "ws-test", workspaceKind: "shared", role: "editor", name: "@wren" };
  served.objectBots = { lifecycleUnreached };
  const write = (content) => toolWriteNote(served, "team", [{ prefix: "projects", vis: "team" }], new PrivacyOverrides(), { path: PATH, content });
  const said = (result) => (result?.content ?? []).map((part) => part.text).join("\n");
  const refused = await write(page("Outside Driver"));
  assert.equal(refused.isError, true);
  assert.match(said(refused), /assignee Outside Driver has no mailbox here/);
  assert.equal(await base.get(PATH), null, "nothing was written");
  const ok = await write(page("Wren"));
  assert.notEqual(ok.isError, true, said(ok));
});
