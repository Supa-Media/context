// A project may only be given to somebody with a mailbox (SUPA-473; Seyi, 2026-12-26), through the write tool. The rule and
// its cases are the app's (`packages/projects/rules/inbox.js`, `packages/projects/tests/inbox.test.mjs`). Fake values only.
//
// Sabotage: drop the `inbox` check from `src/projects/saveHooks.js`, or answer null from `unreachedNames` → this fails.
import test from "node:test";
import assert from "node:assert/strict";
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
