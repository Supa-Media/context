// With no org chart, mail to a position is refused and writes nothing; mail to a bot or a person still arrives.
// The gateway's own `write mail` tool, asking the real object which positions there are.
import assert from "node:assert/strict";
import { test } from "node:test";
import mail from "../../../packages/shared/src/mail.cjs";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { objectFirstBots } from "../src/store/objectBots.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { toolMailNote } from "../src/tools/notes/mail.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";
import { NOTES, ROOTS, withoutChart, world, WS } from "./chartApartWorld.mjs";

const NOTE = "projects/devops/mail/ben.md";
/** Ben's own conversation with Forge, where a line to that bot belongs. */
const FORGES = "bots/ada/forge/mail/cursor--ben.md";
/** Ada wrote here first, so Ada is one of its people. */
const START = (() => {
  let text = "# Mail with Devops\n";
  const line = mail.appendMail(text, { from: "ada", to: "everyone", at: "2027-01-01T09:00:00.000Z", text: "Hello" });
  for (const change of line.changes) text = text.slice(0, change.from) + change.insert + text.slice(change.to);
  return text;
})();

/** Ben's connection, its notes in memory and its positions asked of `w`. */
async function gateway(w) {
  const base = createMemoryStore();
  for (const [path, body] of Object.entries({ ...NOTES, [NOTE]: START, [FORGES]: "# Mail with Forge\n" })) await base.put(path, body);
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: ROOTS.map((prefix) => ({ prefix, visibility: "team" })), notes: [] },
    setAccess: async (change) => ({ ok: true, version: (change.expectedVersion ?? 1) + 1 }),
  });
  store.actor = { workspaceId: WS, workspaceSlug: "team", workspaceKind: "shared", client: "Cursor · @ben", clientName: "Cursor", grantId: "grant-1", name: "@ben", role: "editor" };
  Object.defineProperty(store, "env", { value: { CONTEXT_ORG_CORE: "on", CONTEXT_DELEGATE_SEAT: "on" }, configurable: true });
  store.objectBots = objectFirstBots({ client: w.client, home: "object", scope: "team", names: [], workspaceId: WS, log: () => {} });
  store.treeEntries = async () => (await base.list({})).objects;
  const rules = ROOTS.map((prefix) => ({ prefix, vis: "team" }));
  const text = async (path = NOTE) => (await (await base.get(path))?.text()) ?? "";
  return {
    text,
    send: async (to, path = NOTE) => {
      const result = await toolMailNote(store, "team", rules, new PrivacyOverrides(), { path, mail: { text: "Can you take this?", to, kind: "ask", used: 1 } });
      return { refused: result.isError === true, said: result.content.map((part) => part.text).join("\n") };
    },
    lastTo: async () => mail.parseMail(await text()).events.filter((event) => event.kind === "mail").at(-1)?.to ?? null,
  };
}

test("with the chart, mail to a position arrives", async () => {
  const g = await gateway(await world());
  const sent = await g.send("role:pos-3");
  assert.equal(sent.refused, false, sent.said);
  assert.equal(await g.lastTo(), "role:pos-3");
});

test("with no chart, mail to a position is refused and nothing is written", () =>
  withoutChart(async () => {
    const g = await gateway(await world());
    for (const to of ["role:pos-3", "role:pos-1"]) {
      const sent = await g.send(to);
      assert.equal(sent.refused, true, sent.said);
      assert.match(sent.said, /^refused/);
      assert.equal(await g.text(), START, "not one line was written");
    }
  }));

test("with no chart, mail to a bot and to a person still arrives", () =>
  withoutChart(async () => {
    const g = await gateway(await world());
    for (const [to, path] of [["forge", FORGES], ["ada", NOTE]]) {
      const sent = await g.send(to, path);
      assert.equal(sent.refused, false, `${to}: ${sent.said}`);
      assert.match(await g.text(path), /Can you take this\?/);
    }
  }));
