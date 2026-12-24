/**
 * `tex_connectors` (`src/tools/texConnectors.js`): the live reads Tex's own code makes of a person's mail, calendar,
 * Slack and Google Chat (a check-in's new mail, today's calendar and messages; a page's upload of an email) are made
 * by Context through the Tex service's door (`callTexAction`), never by Tex calling the store. These call that door
 * as Tex's client does, and prove: only the five
 * reads, each with exactly its call site's arguments, reach the store, and a refused one never touches it; Slack is
 * the only app, and only `auth.test` and `search.messages`; no argument names another workspace, person or token, and
 * the control plane is asked with the session's own token and workspace whatever is passed; a model's call never
 * reaches the action; and the call sites answer as before, no store read and a failing one included.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted (2026-11-28):
 *
 * 1. `slackRefusal` returning null for every call: "Slack is the one app, and only the two reads a check-in makes"
 *    fails.
 * 2. `email_new`'s check returning null: "a read outside the allow-list, or with arguments its call site never
 *    passes, is refused and the store is never touched" fails.
 */

import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

import { callTexAction, callToolForSession } from "../src/tools/session.js";
import { attachLinkCalls } from "../src/http/routing.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { withServedTree } from "./servedTree.mjs";

const session = (userId = "user_a", workspaceId = "ws_1") => ({
  scope: "private",
  scopes: ["context:read", "context:write", "context:private"],
  workspaceId,
  accessToken: `token_${userId}`,
  actorUserId: userId,
  actorClientId: "context_texts",
  role: "owner",
});

/** A store whose five reads record what they were asked, and answer `ok`. */
function readsStore() {
  const calls = [];
  const said = (name) => async (...args) => (calls.push([name, ...args]), { ok: true, from: name });
  return {
    calls,
    store: {
      email: { read: said("email.read"), search: said("email.search"), send: said("email.send"), draft: said("email.draft") },
      calendar: { days: said("calendar.days"), change: said("calendar.change") },
      googleChat: { recent: said("googleChat.recent"), send: said("googleChat.send"), conversation: said("googleChat.conversation") },
      connectors: { call: said("connectors.call"), request: said("connectors.request"), apps: said("connectors.apps") },
      mailHealth: { read: said("mailHealth.read"), raise: said("mailHealth.raise"), onboarding: said("mailHealth.onboarding") },
      browserProfiles: { get: said("browserProfiles.get"), forget: said("browserProfiles.forget") },
    },
  };
}

const action = (store, args, who = session()) => callTexAction({ name: "tex_connectors", arguments: args }, store, who);

/** One of each read, exactly as its call site makes it. */
const ALLOWED = [
  [{ read: "email_read", address: "dev@example.com", message_id: "abc123" }, ["email.read", "dev@example.com", "abc123", undefined]],
  [{ read: "email_read", address: "dev@example.com", message_id: "abc123", attachment: 2 }, ["email.read", "dev@example.com", "abc123", { attachment: 2 }]],
  [{ read: "email_new", query: "after:1761156000 in:inbox", limit: 10 }, ["email.search", { query: "after:1761156000 in:inbox", limit: 10, outsideSync: false, all: true }]],
  [{ read: "calendar_day", date: "2026-10-22" }, ["calendar.days", { date: "2026-10-22", days: 1 }]],
  [{ read: "google_chat_recent", since: 1761156000000 }, ["googleChat.recent", { since: 1761156000000 }]],
  [{ read: "mail_health" }, ["mailHealth.read"]],
  [{ read: "onboarding_state" }, ["mailHealth.onboarding"]],
  // browser_profile and browser_profile_forget answer the grant's own browser's tags only: texConnectorsBrowserGroup.test.mjs.
  [
    { read: "mail_health_raise", mailboxes: [{ address: "dev@example.com", state: "needs_reconnect" }, { address: "work@example.com", state: "stale" }] },
    ["mailHealth.raise", [{ address: "dev@example.com", state: "needs_reconnect" }, { address: "work@example.com", state: "stale" }]],
  ],
  [{ read: "slack", method: "auth.test", args: {} }, ["connectors.call", { provider: "slack", method: "auth.test", args: {} }]],
  [
    { read: "slack", method: "search.messages", args: { query: "<@U0ME> after:2026-10-21", sort: "timestamp", sort_dir: "desc", count: 20 } },
    ["connectors.call", { provider: "slack", method: "search.messages", args: { query: "<@U0ME> after:2026-10-21", sort: "timestamp", sort_dir: "desc", count: 20 } }],
  ],
];

test("each read makes exactly its call site's store call and hands back the store's answer", async () => {
  for (const [args, expected] of ALLOWED) {
    const { store, calls } = readsStore();
    const result = await action(store, args);
    assert.notEqual(result.isError, true, JSON.stringify(args));
    assert.deepEqual(result.structuredContent, { available: true, answer: { ok: true, from: expected[0] } });
    assert.deepEqual(calls, [expected]);
  }
});

test("a read outside the allow-list, or with arguments its call site never passes, is refused and the store is never touched", async () => {
  const refused = [
    {},
    { read: "email_send" },
    { read: "calendar_change", date: "2026-10-22" },
    { read: "toString" },
    { read: "__proto__" },
    { read: "email_read", address: "dev@example.com" },
    { read: "email_read", address: "Dev@Example.com", message_id: "abc123" },
    { read: "email_read", address: "dev@example.com", message_id: "../abc" },
    { read: "email_read", address: "dev@example.com", message_id: "abc123", attachment: 0 },
    { read: "email_read", address: "dev@example.com", message_id: "abc123", options: { attachment: 1 } },
    { read: "email_new", query: "from:boss@example.com", limit: 10 },
    { read: "email_new", query: "after:1 in:inbox", limit: 500 },
    { read: "email_new", query: "after:1 in:inbox", limit: 10, outsideSync: true },
    { read: "email_new", query: "after:1 in:inbox", limit: 10, address: "other@example.com" },
    { read: "calendar_day", date: "2026-10-22", days: 30 },
    { read: "calendar_day", date: "tomorrow" },
    { read: "google_chat_recent", since: "yesterday" },
    { read: "google_chat_recent", since: 1, space: "spaces/AAA" },
    { read: "mail_health", address: "other@example.com" },
    { read: "onboarding_state", workspace: "ws_2" },
    { read: "browser_profile", owner: "A".repeat(64), chat: null },
    { read: "browser_profile", owner: "a".repeat(63), chat: null },
    { read: "browser_profile", owner: "a".repeat(64) },
    { read: "browser_profile", owner: "a".repeat(64), chat: "group-1" },
    { read: "browser_profile", owner: "a".repeat(64), chat: null, workspaceId: "ws_2" },
    { read: "browser_profile", owner: "a".repeat(64), chat: null, provider: "cloudflare" },
    { read: "browser_profile_forget" },
    { read: "browser_profile_forget", owner: "a".repeat(64), profileId: "p1" },
    { read: "mail_health_raise" },
    { read: "mail_health_raise", mailboxes: [] },
    { read: "mail_health_raise", mailboxes: [{ address: "dev@example.com", state: "recovering" }] },
    { read: "mail_health_raise", mailboxes: [{ address: "dev@example.com", state: "healthy" }] },
    { read: "mail_health_raise", mailboxes: [{ address: "", state: "stale" }] },
    { read: "mail_health_raise", mailboxes: [{ address: `${"a".repeat(250)}@example.com`, state: "stale" }] },
    { read: "mail_health_raise", mailboxes: Array.from({ length: 31 }, (_, i) => ({ address: `m${i}@example.com`, state: "stale" })) },
    { read: "mail_health_raise", mailboxes: "dev@example.com" },
    { read: "mail_health_raise", mailboxes: [{ address: "dev@example.com", state: "stale" }], workspaceId: "ws_2" },
  ];
  for (const args of refused) {
    const { store, calls } = readsStore();
    const result = await action(store, args);
    assert.equal(result.isError, true, JSON.stringify(args));
    assert.deepEqual(calls, [], JSON.stringify(args));
  }
});

test("Slack is the one app, and only the two reads a check-in makes", async () => {
  const refused = [
    { read: "slack", method: "chat.postMessage", args: { channel: "C1", text: "hi" } },
    { read: "slack", method: "conversations.history", args: { channel: "C1" } },
    { read: "slack", method: "auth.test", args: { token: "x" } },
    { read: "slack", method: "auth.test" },
    { read: "slack", method: "search.messages", args: { query: "password", sort: "timestamp", sort_dir: "desc", count: 20 } },
    { read: "slack", method: "search.messages", args: { query: "to:me after:2026-10-21", sort: "timestamp", sort_dir: "desc", count: 1000 } },
    { read: "slack", method: "search.messages", args: { query: "to:me after:2026-10-21", sort: "timestamp", sort_dir: "desc", count: 20, channel: "C1" } },
    { read: "slack", provider: "github", method: "auth.test", args: {} },
  ];
  for (const args of refused) {
    const { store, calls } = readsStore();
    const result = await action(store, args);
    assert.equal(result.isError, true, JSON.stringify(args));
    assert.deepEqual(calls, [], JSON.stringify(args));
  }
});

test("no argument names another workspace, person or token: refused, and the control plane is asked as the session", async () => {
  const { store, calls } = readsStore();
  for (const extra of [{ context: "@band" }, { workspace: "ws_2" }, { workspaceId: "ws_2" }, { accessToken: "token_b" }, { user: "user_b" }]) {
    assert.equal((await action(store, { read: "calendar_day", date: "2026-10-22", ...extra })).isError, true, JSON.stringify(extra));
  }
  assert.deepEqual(calls, []);
  // The store's reads, as the gateway attaches them, ask the control plane with the session's own token and workspace.
  const asked = [];
  const controlPlane = new Proxy({}, { get: (_target, name) => async (...args) => (asked.push([name, ...args]), { ok: true }) });
  const own = {};
  attachLinkCalls(own, session("user_a", "ws_1"), controlPlane, {});
  asked.length = 0;
  for (const [args] of ALLOWED) assert.notEqual((await action(own, args, session("user_b", "ws_2"))).isError, true);
  assert.equal(asked.length, ALLOWED.length);
  assert.ok(asked.every(([, token, workspace]) => token === "token_user_a" && workspace === "ws_1"), JSON.stringify(asked));
});

test("a model's call, Tex's included, is told there is no such tool", async () => {
  const store = withPrivacyAuthority(withServedTree(createMemoryStore()), { rules: { etag: "rows-v1", accessVersion: 1, folders: [], notes: [] } });
  store.actor = { workspaceId: "ws_1", userId: "user_a", clientId: "context_texts", workspaceKind: "personal", role: "owner" };
  store.contexts = [{ current: true, kind: "personal" }];
  const { store: reads, calls } = readsStore();
  Object.assign(store, reads);
  for (const [args] of ALLOWED) {
    const result = await callToolForSession({ name: "tex_connectors", arguments: args }, store, session());
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /unknown tool/);
  }
  assert.deepEqual(calls, []);
});

test("a read the store has no way to make answers available: false, and a failing read answers an error without its words", async () => {
  for (const args of [
    { read: "email_new", query: "after:1 in:inbox", limit: 10 },
    { read: "calendar_day", date: "2026-10-22" },
    { read: "google_chat_recent", since: 0 },
    { read: "slack", method: "auth.test", args: {} },
    { read: "mail_health" },
  ]) {
    assert.deepEqual((await action({}, args)).structuredContent, { available: false }, JSON.stringify(args));
  }
  const failing = { calendar: { days: async () => { throw new Error("secret-ish upstream detail"); } } };
  const result = await action(failing, { read: "calendar_day", date: "2026-10-22" });
  assert.equal(result.isError, true);
  assert.doesNotMatch(JSON.stringify(result), /secret-ish/);
});

test("a raise hands the control plane only each mailbox's address and state, whatever else rides along", async () => {
  const { store, calls } = readsStore();
  const result = await action(store, { read: "mail_health_raise", mailboxes: [{ address: "dev@example.com", state: "store_full", tell: true, workspaceId: "ws_2", accessToken: "token_b" }] });
  assert.notEqual(result.isError, true);
  assert.deepEqual(calls, [["mailHealth.raise", [{ address: "dev@example.com", state: "store_full" }]]]);
});

test("a check-in's mailbox reads go through the door: the store's answer back, unavailable where it cannot ask, a failed raise never reaching the store", async () => {
  const mailboxes = [{ address: "dev@example.com", state: "needs_reconnect", tell: true }];
  const raised = [];
  const store = { mailHealth: { read: async () => mailboxes, raise: async (given) => (raised.push(given), 1) } };
  assert.deepEqual((await action(store, { read: "mail_health" })).structuredContent, { available: true, answer: mailboxes });
  assert.deepEqual((await action({}, { read: "mail_health" })).structuredContent, { available: false }, "no way to ask: no news");
  assert.equal((await action({ mailHealth: { read: async () => { throw new Error("down"); } } }, { read: "mail_health" })).isError, true, "a failed read is no news");
  const raise = await action(store, { read: "mail_health_raise", mailboxes: mailboxes.map(({ address, state }) => ({ address, state })) });
  assert.notEqual(raise.isError, true);
  assert.deepEqual(raised, [[{ address: "dev@example.com", state: "needs_reconnect" }]]);
  assert.equal((await action({ mailHealth: { raise: async () => { throw new Error("down"); } } }, { read: "mail_health_raise", mailboxes })).isError, true);
  assert.equal((await action(store, { read: "mail_health_raise", mailboxes: [{ address: "dev@example.com", state: "recovering" }] })).isError, true);
  assert.equal(raised.length, 1, "a refused raise never reaches the store");
});
