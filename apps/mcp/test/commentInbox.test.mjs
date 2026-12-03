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
import { refusedMention, withMentions, followComments, answeredComment } from "../src/tools/notes/commentPeople.js";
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
