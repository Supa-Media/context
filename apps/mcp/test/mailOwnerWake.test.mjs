import assert from "node:assert/strict";
import { test } from "node:test";
import { callTool } from "../src/tools/dispatch.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

const inbox = "bots/nora/ledger/mail/nora.md";
async function fixture({ owner = "@nora", writable = true, bots = [], staged = true, managed = true, first = false } = {}) {
  const base = createMemoryStore();
  await base.put("bots/nora/ledger/about.md", '---\nholder: Ledger\nkind: agent\nbot: grok\nbelongs_to: "@nora"\nmail_name: ledger\nruns_on: ' + (managed ? 'cloudflare' : 'self-hosted') + '\n---\n');
  if (!first) await base.put(inbox, "# Inbox\n\n```mail\n- 2026-10-15T18:21:04.512Z ledger (App) joined\n```\n");
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "bots", visibility: "team" }], notes: [] },
    async setAccess(change) { return { ok: true, version: (change.expectedVersion ?? 1) + 1 }; },
  });
  const workspaceId = "workspace";
  const grantId = "grant";
  store.actor = { workspaceId, workspaceKind: "shared", role: "owner", name: owner, userId: "person", clientId: "codex", grantId, client: "Codex" };
  const session = { workspaceId, workspaceSlug: "team", actorUserId: "person", actorClientId: "codex", grantId, scopes: writable ? ["context:read","context:write"] : ["context:read"] };
  const served = store.treeFacts;
  store.treeFacts = async (req) => req.ask === "jobs" ? { served: true, jobs: { areas: "areas", projects: "projects" }, roots: ["areas","projects"] } : served(req);
  store.treeEntries = async () => (await base.list({})).objects;
  store.env = { CONTEXT_BOT_RUNNER: "on", CONTEXT_UNIFIED_INBOX: "team", BOT_RUNNER: { fetch() {} } };
  store.objectReading = { home: "object", scope: "private", workspaceId, names: [], client: { mail: { bound: async () => ({ served: true, bots }) } } };
  const calls = [];
  store.objectMail = { urgent: async (path, fields) => { calls.push({ path, ...fields }); return { ok: staged }; } };
  const call = (extra = {}, path = inbox) => callTool("write_note", { path, mail: { text: "Restore checks", kind: "ask", to: "ledger", urgent: true, ...extra } }, store, "team", { session });
  return { store, calls, call, base };
}
const text = (result) => result.content.map((part) => part.text).join("\n");
test("owner can send one authenticated urgent ask without a bot escalation reason", async () => {
  const { call, calls } = await fixture();
  const result = await call();
  assert.ok(!result.isError, text(result));
  assert.match(text(result), /as @nora/);
  assert.deepEqual(calls, [{ path: inbox, sender: "@nora", to: "ledger", at: calls[0].at, human: true }]);
});
test("urgent owner delivery fails closed on mismatched identity, path, grant or sender", async () => {
  for (const [options, extra, path] of [
    [{ owner: "@lee" }], [{ writable: false }], [{ managed: false }], [{}, { as: "lead" }], [{}, { sender: "@lee" }], [{}, {}, "bots/nora/ledger/mail/lee.md"],
  ]) {
    const { call, calls } = await fixture(options);
    const result = await call(extra, path);
    assert.ok(result.isError, text(result));
    assert.deepEqual(calls, []);
  }
});
test("owner cannot claim an immediate wake when staging fails", async () => {
  const { call } = await fixture({ staged: false });
  const result = await call();
  assert.ok(result.isError);
  assert.match(text(result), /urgent/i);
});
test("bound bot cannot claim its owner's override", async () => {
  const { call, calls } = await fixture({ bots: [{ bot: "lead", name: "Lead" }] });
  const result = await call({ topic: "Delivery", used: 0, human: true });
  assert.ok(result.isError || /Urgent wake skipped/.test(text(result)), text(result));
  assert.deepEqual(calls, []);
});

test("first urgent assignment creates the owner note and appends the authenticated sender", async () => {
  const { call, calls, base } = await fixture({ first: true });
  const result = await call();
  assert.ok(!result.isError, text(result));
  assert.equal(calls.length, 1);
  const saved = await base.get(inbox);
  assert.match(await saved.text(), /@nora .*to ledger .*ask/);
  // SUPA-267: a person's plain send to a bot is urgent anyway, with no toggle: urgent:false is ignored, and the row is
  // staged for the line as signed (the connection's name), from the authenticated session.
  const normal = await call({ urgent: false, used: 0, topic: "Other" });
  assert.match(text(normal), /as codex/);
  assert.equal(calls.length, 2);
  assert.deepEqual({ ...calls[1], at: undefined }, { path: inbox, sender: "codex", to: "ledger", at: undefined, human: true });
});

test("with CONTEXT_OWNER_MAIL_URGENT=off a plain send stages nothing and urgent stays owner-only (SUPA-267 check 12)", async () => {
  const { call, calls, store } = await fixture();
  store.env.CONTEXT_OWNER_MAIL_URGENT = "off";
  const normal = await call({ urgent: false, used: 0, topic: "Other" });
  assert.ok(!normal.isError, text(normal));
  assert.deepEqual(calls, []);
  const { call: other, calls: none, store: lee } = await fixture({ owner: "@lee" });
  lee.env.CONTEXT_OWNER_MAIL_URGENT = "off";
  assert.ok((await other()).isError);
  assert.deepEqual(none, []);
});

test("a bot card that cannot be read never fails the owner's send: it goes as ordinary mail and says so", async () => {
  const { store, call, calls } = await fixture();
  store.treeEntries = async () => { throw new Error("listing down"); };
  const facts = store.treeFacts;
  store.treeFacts = async (req) => (req.ask === "props" ? { served: false } : facts(req));
  const result = await call({ used: 0, topic: "Checks" });
  assert.ok(!result.isError, text(result));
  assert.match(text(result), /mail: sent \(ask\) to ledger[\s\S]*Urgent wake skipped/);
  assert.deepEqual(calls, []);
});
