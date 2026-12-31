// A project may only be given to somebody with a mailbox (SUPA-473; Seyi, 2026-12-26), through the write tool. The rule and
// its cases are the app's (`packages/projects/rules/inbox.js`, `packages/projects/tests/inbox.test.mjs`). Fake values only.
//
// Sabotage: drop the `inbox` check from `src/projects/saveHooks.js`, or answer null from `unreachedNames` → this fails.
import test from "node:test";
import assert from "node:assert/strict";
import { checkSave } from "../src/projects/saveHooks.js";
import { toolWriteNote } from "../src/tools/notes/write.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

const PATH = "projects/demo/about.md";
const page = (assignee, more = "status: in progress") => `---\ntitle: Demo\n${assignee === null ? "" : `assignee: ${assignee}\n`}${more}\n---\n# Demo\n`;
const lifecycleUnreached = async (names) => names.filter((name) => ["Outside Driver", "ghost"].includes(name));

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

test("the rule reads projects as the gateway does: ids, folders, holders, statuses and lifecycle sheets", async () => {
  const lost = { objectBots: { lifecycleUnreached: async (names) => names } };
  const save = async (path, previous, content) => (await checkSave(lost, { path, previous, content, sheet: path.endsWith(".csv"), options: {} })).refusal ?? null;
  assert.equal(await save(PATH, page("ghost"), page("ghost", "status: verifying")), null, "one it already had");
  assert.equal(await save(PATH, page("ghost"), page("ghost (until Monday)")), null, "the same holder, with a note beside the name");
  assert.equal(await save(PATH, null, page("ghost", "status: done")), null, "finished");
  assert.equal(await save(PATH, null, page("unassigned")), null, "nobody");
  assert.equal(await save("areas/shop/demo.md", null, page("ghost")), null, "no project");
  assert.match(await save("areas/shop/demo.md", null, page("ghost", "id: DEMO-4")), /assignee ghost has no mailbox here/);
  const sheet = "id,step,type,owner,state,link\nqa,QA,verification,Ghost Bot,waiting,\n";
  assert.match(await save("projects/demo/lifecycle.csv", null, sheet), /step qa \(owner Ghost Bot\) has no inbox/);
  assert.equal(await save("projects/demo/lifecycle.csv", sheet, sheet), null, "a sheet from before the rule");
  assert.equal(await save("projects/_templates/demo/lifecycle.csv", null, sheet), null, "a template's placeholders");
  assert.equal(await save("projects/demo/budget.csv", null, sheet), null, "another sheet");
});
