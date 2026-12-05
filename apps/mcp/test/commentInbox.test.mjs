// The gateway's side of "every comment reaches someone" (projects/doc-collaboration, part 1): `fetch comments:`, the
// app's `/files/comments`, a refused mention, mentions and follows through `write { action: "comment" }`. Each runs
// against a real workspace object (`WorkspaceStore`) through the same client the gateway uses. Fake values only.
//
// Sabotage: make `refusedMention` return null → "a mention of someone who can't open the note" fails; count only the
// listed items in `commentInbox.js` → "the same counts" fails (the app's mail filter lists none).
import test from "node:test";
import assert from "node:assert/strict";
import comments from "../../../packages/shared/src/comments.cjs";
import { objectFirstComments } from "../src/store/objectComments.js";
import { refusedMention, withMentions, followComments, answeredComment, delegateAuthor } from "../src/tools/notes/commentPeople.js";
import { toolListComments, commentsOrientSection } from "../src/tools/commentsList.js";
import { handleComments } from "../src/http/commentsRoute.js";
import { translateFetch } from "../src/tools/v2/searchFetch.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;
const durableSqlite = skip ? null : (await import("./durableSqlite.mjs")).durableSqlite;

const BODY = "# Plan\n\nThe launch is Monday.\n";
const PLAN_ID = "0199a000-0000-7000-8000-0000000000e1";

function start(text, { author, body, at, quote = "launch" }) {
  const outcome = comments.addThread(text, { quote, author, body, at });
  return { text: comments.applyChanges(text, outcome.changes), id: outcome.id };
}

/** A personal workspace's object for `@ada`, a team note with a fresh thread by `@kim`, and the gateway's client. */
async function world() {
  const { WorkspaceStore } = await import("../src/workspaceStore.js");
  const { sql, transact } = durableSqlite();
  const waits = [];
  const state = {
    id: { toString: () => "object-comment-inbox" },
    storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
    waitUntil: (promise) => waits.push(promise),
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
  };
  const object = new WorkspaceStore(state, { CONTROL_PLANE_URL: "https://control.example.test", GATEWAY_SECRET: "fake-secret" });
  const inner = object.ready();
  inner.rows.pinWorkspace("ws_fake");
  inner.rows.put([{ id: "folder-0", path: "projects", kind: "folder", at: 1 }]);
  inner.rows.putRules({ etag: "m.1", accessVersion: 1, folders: [{ prefix: "projects", visibility: "team" }], notes: [] }, "member");
  inner.rows.setHome("object");
  inner.rows.markBackfilled(1);
  inner.members.setMeta("identity", { slug: "ada", kind: "personal" });
  const call = async (op, body) =>
    await (await object.fetch(new Request(`https://tex-store.internal/${op}`, { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify({ workspaceId: "ws_fake", ...body }) }))).json();
  const first = start(BODY, { author: "@kim", body: "new thread here", at: new Date().toISOString() });
  await call("ws.create", { path: "projects/plan.md", noteId: PLAN_ID, key: `notes/${PLAN_ID}.md`, text: first.text, tier: "team", at: 5 });
  for (let i = 0; i < 5; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await Promise.allSettled(waits.splice(0));
  }
  const client = { comments: async (action, fields) => await call(`ws.comments.${action}`, fields) };
  const asked = [];
  const objectComments = objectFirstComments(
    { client, home: "object", scope: "team", names: [], workspaceId: "ws_fake", userId: "u_ada" },
    { resolveHandles: async (handles) => (asked.push(...handles), { ok: true, resolved: handles.map((handle) => ({ handle, grantee: null })) }) },
  );
  const store = { objectComments, actor: { name: "@ada", userId: "u_ada", clientId: "mcp_client_fake" } };
  return { store, thread: first.id, asked, call };
}

test("fetch comments: is the list of comments for you", () => {
  const routed = translateFetch({ id: "comments:", args: { filter: "unread" } });
  assert.equal(routed.name, "list_comments");
  assert.deepEqual(routed.arguments, { filter: "unread" });
});

test("a mention is the words @name in the comment, each once", () => {
  assert.deepEqual(withMentions("can you look?", ["kim", "@lee"]), { text: "can you look? @kim @lee" });
  assert.deepEqual(withMentions("@kim can you look?", ["kim"]), { text: "@kim can you look?" });
  assert.match(withMentions("x", ["not a name!"]).error, /@handles or bot names/);
});

test("a mention of someone who can't open the note is refused, naming them", { skip }, async () => {
  const { store, asked } = await world();
  const refused = await refusedMention(store, "projects/plan.md", "@stranger and @ada, look");
  assert.equal(refused?.isError, true);
  assert.match(refused.content[0].text, /^not written: @stranger isn.t someone this workspace can confirm may open this note/);
  assert.doesNotMatch(refused.content[0].text, /@ada/);
  // The control plane was asked once about the name the object did not know.
  assert.deepEqual(asked, ["@stranger"]);
  assert.equal(await refusedMention(store, "projects/plan.md", "@ada look"), null);
});

test("fetch comments: and the app's /files/comments give the same counts", { skip }, async () => {
  const { store } = await world();
  const fetched = (await toolListComments(store, {})).content[0].text;
  assert.match(fetched, /^comments: 1 comment for you \(1 unread\)/);
  assert.match(fetched, /@kim started a thread on your note/);
  assert.match(fetched, /projects\/plan\.md \(note 0199a000-0000-7000-8000-0000000000e1, thread [a-z0-9]+\) on "launch": "new thread here"/);
  const session = { actorClientId: "context_console", workspaceId: "ws_fake", actorUserId: "u_ada", workspaces: [{ kind: "personal", role: "owner", slug: "ada" }] };
  for (const filter of ["all", "comments", "subscribed", "mail"]) {
    const request = new Request("https://gateway.example.test/@ada/files/comments", { method: "POST", body: JSON.stringify({ workspaceId: "ws_fake", filter }) });
    const answer = await (await handleComments(request, store, session)).json();
    assert.equal(answer.served, true);
    assert.deepEqual(answer.counts, { total: 1, unread: 1, overdue: 0 }, filter);
    assert.equal(answer.items.length, filter === "all" || filter === "comments" ? 1 : 0, filter);
  }
  const orient = await commentsOrientSection(store);
  assert.match(orient, /1 comment for you \(1 unread\)/);
  // An agent's connection is refused the app's route, and a call filed under another workspace never reaches the object.
  const agent = await handleComments(new Request("https://gateway.example.test/x", { method: "POST", body: JSON.stringify({ workspaceId: "ws_fake" }) }), store, { ...session, actorClientId: "mcp_client_fake" });
  assert.equal(agent.status, 403);
  const other = await handleComments(new Request("https://gateway.example.test/x", { method: "POST", body: JSON.stringify({ workspaceId: "ws_other" }) }), store, session);
  assert.equal(other.status, 409);
});

const SECRET_ID = "0199a000-0000-7000-8000-0000000000e2";
const appSession = { actorClientId: "context_console", workspaceId: "ws_fake", actorUserId: "u_ada", workspaces: [{ kind: "personal", role: "owner", slug: "ada" }] };
const ask = async (store, body) =>
  await (await handleComments(new Request("https://gateway.example.test/@ada/files/comments", { method: "POST", body: JSON.stringify({ workspaceId: "ws_fake", ...body }) }), store, appSession)).json();

/** A note the team-scope session can't open: written private, outside the team folder. */
async function withSecret(call) {
  const secret = start("# Salaries\n\nThe launch budget.\n", { author: "@ada", body: "owner only", at: new Date().toISOString() });
  await call("ws.create", { path: "vault/salaries.md", noteId: SECRET_ID, key: `notes/${SECRET_ID}.md`, text: secret.text, tier: "private", at: 6 });
  return secret.id;
}

test("the app's answer names the notes the caller subscribed to, and only ones they may open", { skip }, async () => {
  const { store, call } = await world();
  assert.deepEqual((await ask(store, {})).subscriptions, []);
  assert.equal((await ask(store, { follow: { path: "projects/plan.md", mode: "subscribe" } })).followed, true);
  assert.deepEqual((await ask(store, {})).subscriptions, ["projects/plan.md"]);
  // Subscribed to a note at a wider clearance than this session's: the session's answer never names it.
  await withSecret(call);
  const wide = await call("ws.comments.follow", { reader: { handle: "@ada", userId: "u_ada" }, path: "vault/salaries.md", mode: "subscribe", scope: "private", audience: "member", userId: "u_ada" });
  assert.equal(wide.ok, true);
  assert.deepEqual((await ask(store, {})).subscriptions, ["projects/plan.md"]);
  assert.equal((await ask(store, { follow: { path: "projects/plan.md", mode: "unsubscribe" } })).followed, true);
  assert.deepEqual((await ask(store, {})).subscriptions, []);
});

test("the app's mention check names who can't be mentioned, and says nothing about a note the caller can't open", { skip }, async () => {
  const { store, asked, call } = await world();
  const open = await ask(store, { check: { path: "projects/plan.md", names: ["@stranger", "ada", "tex"] } });
  assert.deepEqual(open, { served: true, found: true, cantOpen: [], unknown: ["@stranger"] });
  assert.deepEqual(asked, ["@stranger"]);
  await withSecret(call);
  asked.length = 0;
  const hidden = await ask(store, { check: { path: "vault/salaries.md", names: ["@stranger", "@ada"] } });
  const missing = await ask(store, { check: { path: "vault/nothing-here.md", names: ["@stranger", "@ada"] } });
  // A note the session can't open reads exactly as one that isn't there, and nobody is looked up for it.
  assert.deepEqual(hidden, { served: true, found: false, cantOpen: [], unknown: [] });
  assert.deepEqual(hidden, missing);
  assert.deepEqual(asked, []);
  // A check is a question on its own: no follow beside it, and only names.
  for (const check of [{ path: "projects/plan.md", names: [] }, { path: "projects/plan.md", names: ["not a name!"] }, { path: "", names: ["kim"] }]) {
    const refused = await handleComments(new Request("https://gateway.example.test/x", { method: "POST", body: JSON.stringify({ workspaceId: "ws_fake", check }) }), store, appSession);
    assert.equal(refused.status, 400, JSON.stringify(check));
  }
  const both = await handleComments(
    new Request("https://gateway.example.test/x", { method: "POST", body: JSON.stringify({ workspaceId: "ws_fake", check: { path: "projects/plan.md", names: ["kim"] }, follow: { path: "projects/plan.md", mode: "subscribe" } }) }),
    store,
    appSession,
  );
  assert.equal(both.status, 400);
});

test("a bound bot's reply where it holds a person's item is signed '<bot> for @person'", async () => {
  const items = [{ path: "projects/plan.md", thread: "k7f2", via: "@nora" }, { path: "projects/plan.md", thread: "q1b3", via: null }];
  const asked = [];
  const store = (bots) => ({
    actor: { name: "@nora", userId: "u_nora", grantId: `grant-${bots.length}`, client: "Cursor" },
    objectReading: { client: { mail: { bound: async () => ({ served: true, bots }) } }, home: "object", behind: false, scope: "team", names: [], workspaceId: "ws_fake", userId: "u_nora" },
    objectComments: { inbox: async (reader) => (asked.push(reader), { items, counts: {}, subscriptions: [] }) },
  });
  const bound = store([{ bot: "grok-bot", name: "Grok Bot" }]);
  assert.equal(await delegateAuthor(bound, "projects/plan.md", "k7f2", comments.sanitizeAuthor), "Grok Bot for @nora");
  // The object is asked as the bot, from the binding, never from an argument.
  assert.equal(asked[0].bot, "grok-bot");
  // No person's item in that thread, another note, or no binding: signed as any agent.
  assert.equal(await delegateAuthor(bound, "projects/plan.md", "q1b3", comments.sanitizeAuthor), null);
  assert.equal(await delegateAuthor(bound, "projects/other.md", "k7f2", comments.sanitizeAuthor), null);
  assert.equal(await delegateAuthor(store([]), "projects/plan.md", "k7f2", comments.sanitizeAuthor), null);
});

test("replying answers the item; Mute and Subscribe go through the comment action", { skip }, async () => {
  const { store, thread } = await world();
  await answeredComment(store, "projects/plan.md", thread);
  assert.match((await toolListComments(store, {})).content[0].text, /\(0 unread\)/);
  const muted = await followComments(store, "projects/plan.md", { action: "mute", thread });
  assert.match(muted.content[0].text, /muted thread/);
  const subscribed = await followComments(store, "projects/plan.md", { action: "subscribe" });
  assert.match(subscribed.content[0].text, /subscribed to projects\/plan\.md/);
  const noThread = await followComments(store, "projects/plan.md", { action: "mute" });
  assert.equal(noThread.isError, true);
});
