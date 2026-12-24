/**
 * A bot's own store (SUPA-367, `src/botStore.js`): one Durable Object a bot, reached by a bot's own run through
 * `tex_ledger`, taken away in Download as folders, and emptied with its workspace. The world is real pieces over
 * `node:sqlite`: workspace objects answering `serveWorkspaceStore`, `BotStore` objects, the gateway's front door for
 * the download and the Tex service's door for a run. Fake values throughout.
 *
 * ## Sabotage record
 *
 * Each applied alone, run, seen to fail the named case, and reverted (2026-12-24):
 *
 *  1. `botStores.js` keeps every card, not the person's own: "one bot never reaches another's chats" fails.
 *  2. `openStore` skips `judge.sees`: the same case fails (the bot whose card is private).
 *  3. `listStores` answers every store: "the object and the gateway each hold a bot's chats back alone" fails.
 *  4. The route's own filter answers every store: the same case fails.
 *  5. The flag check dropped from `botLedger.js`: "with the flag off, or no store bound" fails.
 *  6. The bot branch dropped from `texLedger.js`: eight cases fail; the chat-name check alone: "one bot never reaches".
 *  7. The object's name check, or its kept owner, dropped: "the object answers its own bot only" fails.
 *  8. The bot's id taken from its mail name: "a renamed bot keeps its chats" fails.
 *  9. A store that could not be emptied not counted: "deleting a workspace empties its bots' stores" fails.
 * 10. A store out of reach answered as one with no chats: "a store that can't be read is never an empty one" fails.
 * 11. A bot's key opened by its own workspace's store: "no ordinary door" fails (`archive_note` asked the bot's object).
 * 12. The erase's mark dropped, or its alarm: "emptied when its card is deleted for good" fails; the mark made for every
 *     erase: the same case fails.
 * 13. `run` empties without looking for the card: "a card that is back under its own id" fails.
 *
 * Another workspace's bot key, and a group chat's own turn, are in `oneKindOfBot.test.mjs`.
 */

import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

import worker from "../src/index.js";
import { BotStore } from "../src/botStore.js";
import { actorFor } from "../src/context/identity.js";
import { sha256Hex } from "../src/controlPlane/index.js";
import { handleBotStores } from "../src/live/botStoresRoute.js";
import { SCOPE_READ, SCOPE_WRITE } from "../src/session.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { withTexRouting } from "../src/store/texRouting.js";
import { callTexStore, gatewayTexStore, texStoreStub } from "../src/texStore/wire.js";
import { texObjects } from "../src/texStore/objects.js";
import { callTexAction } from "../src/tools/session.js";
import { ACCESS_HOMES, objectToken } from "../src/workspaceStore/access.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { bindingRows } from "../src/workspaceStore/bindingRows.js";
import { sealBinding } from "../src/workspaceStore/bindingSeal.js";
import { workspaceFacts } from "../src/workspaceStore/facts.js";
import { workspaceMarks } from "../src/workspaceStore/marks.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { mirrorOutbox } from "../src/workspaceStore/mirrorOutbox.js";
import { personRows } from "../src/workspaceStore/personRows.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { texHost } from "../src/workspaceStore/texHost.js";
import { arrivedSql, durableSql, oneAtATime } from "./texStoreFixture.mjs";
import { durableSqlite } from "./durableSqlite.mjs";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";

const SECRET = "gateway-secret-for-tests-only-0123456789";
const noteId = (n) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
/** The bots' ids: the note ids of their cards. */
const [LEDGER_BOT, HIDDEN_BOT, LIN_BOT] = [noteId(1), noteId(2), noteId(3)];

/** The `BOT_STORE` namespace: real `BotStore` objects by name; `down` holds names that throw. */
function botNamespace() {
  const objects = new Map();
  const down = new Set();
  const asked = [];
  return {
    objects,
    down,
    asked,
    idFromName: (name) => ({ name, toString: () => name }),
    get: (id) => ({
      fetch: async (request) => {
        asked.push(id.name);
        if (down.has(id.name)) throw new Error("object unavailable");
        if (!objects.has(id.name)) objects.set(id.name, new BotStore({ id: { name: id.name }, storage: { sql: durableSql() } }, {}));
        return await objects.get(id.name).fetch(request);
      },
    }),
  };
}

/** Workspace objects by name; each knows its bots' cards from `cards`, as its directory reads them from the notes. */
function workspaceNamespace() {
  const objects = new Map();
  return {
    objects,
    idFromName: (name) => ({ name, toString: () => name }),
    get(id) {
      if (!objects.has(id.name)) {
        const sql = durableSql();
        const bodies = texObjects(sql);
        const held = { cards: [] };
        const store = {
          sql, objects: bodies, facts: workspaceFacts(sql, bodies), rows: workspaceRows(sql), person: personRows(sql), members: workspaceMembers(sql),
          binding: bindingRows(sql), marks: workspaceMarks(sql), mirror: mirrorOutbox(sql), transact: (fn) => fn(), flushMirror: async () => ({ done: true }), mirrorSoon: async () => {},
          areaRoutines: { bots: { cards: () => held.cards } },
        };
        objects.set(id.name, { held, store, fetch: (request) => serveWorkspaceStore(store, request) });
      }
      return objects.get(id.name);
    },
  };
}

const CARDS = [
  { path: "bots/ada/ledger/about.md", slug: "ledger", ownerFolder: "ada", props: {}, id: LEDGER_BOT },
  { path: "bots/ada/hidden/about.md", slug: "hidden", ownerFolder: "ada", props: {}, id: HIDDEN_BOT },
  { path: "bots/lin/helper/about.md", slug: "helper", ownerFolder: "lin", props: {}, id: LIN_BOT },
];
const RULES = { etag: "m.1", accessVersion: 1, folders: [{ prefix: "bots", visibility: "team" }], notes: [{ path: "bots/ada/hidden/about.md", visibility: "private" }] };
const answerFor = (workspaceId) => ({
  binding: { workspaceId, provider: "r2", endpoint: "https://s3.example-folders.test", bucket: `bucket-${workspaceId}`, accessKeyId: `key-${workspaceId}`, secretAccessKey: `secret-${workspaceId}`, capabilities: { conditionalWrite: true, conditionalCreate: true }, notesHome: "object", notesBackfilledAt: 1, status: "active" },
  searchIndex: null, meaningIndex: null, encryptionKey: null, rotation: null, noteCap: null, managedEncryption: null, privacy: RULES, idLayout: "keys", features: {}, keyed: true,
});

/** Ada owns the shared workspace `wsTeam` and Lin is a member of it; Mallory owns `wsOther`, whose bot is called `ledger` too. */
async function world() {
  const spaces = workspaceNamespace();
  const bots = botNamespace();
  const env = { WORKSPACE_STORE: spaces, BOT_STORE: bots, GATEWAY_SECRET: SECRET, CONTROL_PLANE_URL: "https://control.invalid", CONTROL_PLANE_SECRET: "x".repeat(40) };
  const workspace = async (id, cards, members) => {
    const client = workspaceClient(env, id);
    await client.setHome("object");
    await client.setEncryption("none");
    const { store, held } = spaces.get({ name: `workspace:${id}` });
    store.rows.pinWorkspace(id);
    held.cards = cards;
    store.rows.put([{ id: `d-${id}`, path: "bots", kind: "folder", at: 1 }, ...cards.map((card) => ({ id: `f-${card.id}`, path: card.path, kind: "file", at: 2, storageKey: `notes/${card.id}.md`, noteId: card.id, etag: "e" }))]);
    store.rows.putRules(RULES);
    store.members.put("members", members.map(([user, role]) => ({ userId: `u-${user}`, personalWorkspaceId: `p-${user}`, role, groups: [], at: 1 })));
    store.members.setHome("object");
    store.rows.markBackfilled(1);
    store.binding.put({ sealed: await sealBinding(answerFor(id), { secret: SECRET, workspaceId: id }), at: Date.now(), epoch: store.binding.get().epoch });
    return { client, store, held };
  };
  const team = await workspace("wsTeam", [...CARDS], [["ada", "owner"], ["lin", "editor"]]);
  const other = await workspace("wsOther", [{ ...CARDS[0], path: "bots/mallory/ledger/about.md", ownerFolder: "mallory", id: noteId(9) }], [["mallory", "owner"]]);
  /** A console grant for `who` in `ws`; `full` is an owner's full-access connection. */
  const token = async (who, ws, role, { full = true, letter = "a", clientId = "context-console" } = {}) => {
    const personal = `p-${who}`;
    const access = workspaceClient(env, personal).access;
    const bearer = objectToken("access", personal, letter.repeat(43));
    await access.pin(`u-${who}`);
    await access.reach.put([{ workspaceId: personal, slug: who, kind: "personal", role: "owner", groups: [], at: 1 }, { workspaceId: ws, slug: ws.toLowerCase(), kind: "shared", role, groups: [], at: 1 }]);
    await access.connections.put([{ clientId, clientName: "Context", workspaceId: ws, status: "active", at: 1, grantId: `g-${who}-${letter}`, scopes: [SCOPE_READ, SCOPE_WRITE, ...(full ? ["context:private"] : [])], tokenHash: await sha256Hex(bearer), refreshHash: await sha256Hex(`${bearer}r`), expiresAt: Date.now() + 3_600_000 }]);
    await access.setHome(ACCESS_HOMES.OBJECT);
    return bearer;
  };
  return { env, spaces, bots, team, other, token };
}

/** One bot's run, as Tex's Worker reaches the door with that run's grant. */
function run(w, { ws = "wsTeam", who = "ada", bot = "ledger", role = "owner", flags = ["bots.on-tex"], kind = "shared", client = `context_bot_runner_${bot}`, env = w.env } = {}) {
  const session = { workspaceId: ws, workspaceKind: kind, role, scope: "team", scopes: [SCOPE_READ, SCOPE_WRITE], actorUserId: `u-${who}`, actorClientId: client, grantedGroups: [], flags, workspaces: [{ workspaceId: `p-${who}`, slug: who, kind: "personal", role: "owner" }] };
  const store = withTexRouting(createMemoryStore(), { workspaceId: ws, texStore: gatewayTexStore(env) });
  Object.defineProperty(store, "objectReading", { value: { client: workspaceClient(w.env, ws), home: "object", scope: "team", names: [], workspaceId: ws, userId: `u-${who}`, workspaceKind: kind } });
  store.actor = actorFor(session);
  const call = async (args) => await callTexAction({ name: "tex_ledger", arguments: args }, store, session);
  return Object.assign(call, { value: async (args) => (await call(args)).structuredContent?.value });
}

const said = (id, words) => ({ v: 1, id, at: 1_000, kind: "text", event: "text", from: { kind: "person" }, text: words });
const NONE = { methods: null, keeps: false };

/** The workspace's bucket, which backup copies are written behind to, in memory; answers how to put the real `fetch` back. */
function memoryBucket() {
  const real = globalThis.fetch;
  const kept = new Map();
  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    if (url.hostname !== "s3.example-folders.test") return new Response("{}", { status: 503 });
    const headers = { etag: '"e"' };
    if (request.method === "PUT") return kept.set(url.pathname, new Uint8Array(await request.arrayBuffer())), new Response(null, { headers });
    if (request.method === "DELETE") return kept.delete(url.pathname), new Response(null, { status: 204 });
    if (url.searchParams.get("list-type") === "2") return new Response("<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>");
    return kept.has(url.pathname) ? new Response(request.method === "HEAD" ? null : kept.get(url.pathname), { headers }) : new Response("<Error><Code>NoSuchKey</Code></Error>", { status: 404 });
  };
  return () => { globalThis.fetch = real; };
}

async function download(w, token, body, ws = "wsteam") {
  const response = await worker.fetch(new Request(`https://mcp.context.test/@${ws}/files/bot-stores`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) }), w.env, createWorkerCtx().ctx);
  return { status: response.status, body: await response.json() };
}

test("a bot's run keeps its chat in the bot's own object, and nothing of it in the workspace's", async () => {
  const w = await world();
  const ledger = run(w);
  assert.deepEqual((await ledger({ op: "open" })).structuredContent, { methods: ["append", "read"], keeps: true });
  assert.deepEqual(await ledger.value({ op: "append", chat: "texts", entries: [said("t1", "read the brief")] }), { added: 1, seq: 1, kinds: ["text"] });
  assert.equal((await ledger.value({ op: "read", chat: "texts" })).entries[0].text, "read the brief");
  assert.equal((await ledger.value({ op: "read_many", reads: [{ chat: "texts" }, { chat: "texts.threads" }] })).length, 2);
  assert.deepEqual([...w.bots.objects.keys()], [`enam:bot:wsTeam:${LEDGER_BOT}`]);
  assert.deepEqual(w.team.store.objects.list({ prefix: "" }).objects, []);
});

test("one bot never reaches another's chats: not by name, by person, by workspace, nor its person's own", async () => {
  const w = await world();
  await run(w).value({ op: "append", chat: "texts", entries: [said("t1", "ours")] });
  const text = async (call) => ((await call.value({ op: "read", chat: "texts" }))?.entries ?? []).map((entry) => entry.text);
  assert.deepEqual(await text(run(w, { ws: "wsOther", who: "mallory" })), [], "another workspace's bot of the same name");
  assert.deepEqual(await text(run(w, { who: "lin", bot: "helper", role: "editor" })), [], "a colleague's bot here");
  // Lin's grant in the name of Ada's bot; a bot with no card; one whose card this run may not open.
  for (const asked of [{ who: "lin", role: "editor" }, { bot: "nobody" }, { bot: "hidden" }]) {
    const call = run(w, asked);
    assert.deepEqual((await call({ op: "open" })).structuredContent, NONE, JSON.stringify(asked));
    assert.equal((await call({ op: "read", chat: "texts" })).isError, true, JSON.stringify(asked));
  }
  const bot = run(w, { ws: "p-ada", kind: "personal" });
  assert.deepEqual((await bot({ op: "open" })).structuredContent, NONE, "in its person's own workspace, never the person's chat with Tex");
  for (const args of [{ op: "read", chat: "texts", group: "a".repeat(64) }, { op: "read", chat: "other" }, { op: "read_many", reads: [{ chat: "other" }] }, { op: "wipe" }, { op: "chats" }, { op: "keep_warm", chat: "texts", data: {} }]) {
    assert.equal((await run(w)(args)).isError, true, JSON.stringify(args));
  }
});

test("with the flag off, or no store bound, no bot has a store and none is made", async () => {
  const w = await world();
  for (const call of [run(w, { flags: [] }), run(w, { flags: null }), run(w, { env: { ...w.env, BOT_STORE: undefined } })]) {
    assert.deepEqual((await call({ op: "open" })).structuredContent, NONE);
    assert.equal((await call({ op: "append", chat: "texts", entries: [said("t1", "x")] })).isError, true);
  }
  assert.equal(w.bots.objects.size, 0);
  // Everyone who is not a bot's run is answered as before, in the same words.
  assert.match((await run(w, { client: "context_texts" })({ op: "open" })).content[0].text, /^No ledger for this connection/);
});

test("a renamed bot keeps its chats, and the next bot to take its name starts with none", async () => {
  const w = await world();
  await run(w).value({ op: "append", chat: "texts", entries: [said("t1", "before the rename")] });
  const next = noteId(20);
  w.team.held.cards = [{ ...CARDS[0], path: "bots/ada/books/about.md", slug: "books" }, { ...CARDS[0], id: next }];
  w.team.store.rows.put([
    { id: `f-${LEDGER_BOT}`, path: "bots/ada/books/about.md", kind: "file", at: 3, storageKey: `notes/${LEDGER_BOT}.md`, noteId: LEDGER_BOT, etag: "e" },
    { id: `f-${next}`, path: "bots/ada/ledger/about.md", kind: "file", at: 3, storageKey: `notes/${next}.md`, noteId: next, etag: "e" },
  ]);
  assert.equal((await run(w, { bot: "books" }).value({ op: "read", chat: "texts" })).entries[0].text, "before the rename");
  assert.deepEqual((await run(w).value({ op: "read", chat: "texts" })).entries, []);
});

test("the object answers its own bot only, whoever asks", async () => {
  const w = await world();
  const object = new BotStore({ id: { name: "enam:bot:wsTeam:b1" }, storage: { sql: durableSql() } }, {});
  const ask = (owner, to = object) => to.fetch(new Request("https://tex-store.internal/list", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "list", options: {} })), ...(owner ? { "x-tex-owner": owner } : {}) } }));
  // Asked first by the wrong ones, so none of them becomes its owner.
  for (const owner of [null, "bot:wsTeam:b2", "bot:wsOther:b1", "person:wsTeam", "chat:b1"]) assert.equal((await ask(owner)).status, 400, String(owner));
  assert.equal((await ask("bot:wsTeam:b1")).status, 200);
  // Where the runtime gives no name, the first owner is kept.
  const unnamed = new BotStore({ storage: { sql: durableSql() } }, {});
  assert.deepEqual([(await ask("bot:wsTeam:b1", unnamed)).status, (await ask("bot:wsTeam:b2", unnamed)).status], [200, 400]);
  const stub = texStoreStub(w.env, { bot: "wsTeam:b1" });
  for (const op of ["schedule", "write_lock", "merge_out", "move_out", "rounds_get", "warm_get"]) await assert.rejects(callTexStore(stub, op, { chat: "texts" }), /failed \(400\)/, op);
});

test("the download: the owner takes every bot's chats, page by page", async () => {
  const w = await world();
  const owner = await w.token("ada", "wsTeam", "owner");
  assert.deepEqual(await download(w, owner, {}), { status: 200, body: { kind: "botStores", bots: [] } });
  await run(w).value({ op: "append", chat: "texts", entries: Array.from({ length: 70 }, (_, n) => said(`t${n}`, `line ${n}`)) });
  await run(w, { who: "lin", bot: "helper", role: "editor" }).value({ op: "append", chat: "texts", entries: [said("h1", "hers")] });
  assert.deepEqual((await download(w, owner, {})).body.bots, [{ bot: LEDGER_BOT, name: "ledger" }, { bot: LIN_BOT, name: "helper" }]);
  assert.deepEqual((await download(w, owner, { bot: LEDGER_BOT })).body, { kind: "botChats", chats: ["texts"] });
  const first = (await download(w, owner, { bot: LEDGER_BOT, chat: "texts" })).body;
  const second = (await download(w, owner, { bot: LEDGER_BOT, chat: "texts", after: first.next })).body;
  assert.deepEqual([first.lines.length, second.lines.length, second.next, JSON.parse(first.manifest).count], [50, 20, null, 70]);
  assert.equal(JSON.parse(second.lines[19]).text, "line 69");
  // A bot whose card is gone still leaves with the workspace's owner.
  w.team.held.cards = [];
  assert.equal((await download(w, owner, {})).body.bots.length, 2);
});

test("the download: nobody but the owner takes a bot's chats that are not their own", async () => {
  const w = await world();
  await run(w).value({ op: "append", chat: "texts", entries: [said("t1", "ada's")] });
  await run(w, { who: "lin", bot: "helper", role: "editor" }).value({ op: "append", chat: "texts", entries: [said("h1", "lin's")] });
  const lin = await w.token("lin", "wsTeam", "editor");
  assert.deepEqual((await download(w, lin, {})).body.bots, [{ bot: LIN_BOT, name: "helper" }], "seeing Ada's card is not enough");
  for (const body of [{ bot: LEDGER_BOT }, { bot: LEDGER_BOT, chat: "texts" }, { bot: noteId(77) }]) assert.deepEqual(await download(w, lin, body), { status: 404, body: { error: "not_found" } }, JSON.stringify(body));
  assert.equal(JSON.parse((await download(w, lin, { bot: LIN_BOT, chat: "texts" })).body.lines[0]).text, "lin's");
  // The owner on a connection without private notes gets their own bot's only.
  const narrow = await w.token("ada", "wsTeam", "owner", { full: false, letter: "b" });
  assert.deepEqual((await download(w, narrow, {})).body.bots, [{ bot: LEDGER_BOT, name: "ledger" }]);
  // Another workspace's owner learns nothing, at their own address or at this one.
  const mallory = await w.token("mallory", "wsOther", "owner");
  assert.deepEqual((await download(w, mallory, {}, "wsother")).body.bots, []);
  assert.equal((await download(w, mallory, { bot: LEDGER_BOT, chat: "texts" }, "wsother")).status, 404);
  assert.notEqual((await download(w, mallory, {})).status, 200);
  // Lin's removal ends it at once, on the same token.
  w.team.store.members.remove("members", ["u-lin"], 9);
  assert.notEqual((await download(w, lin, { bot: LIN_BOT, chat: "texts" })).body.kind, "botLedger");
});

test("no ordinary door reaches a bot's store by its key, for a colleague or for the workspace's owner", async (t) => {
  const w = await world();
  t.after(memoryBucket());
  const plan = noteId(30);
  w.team.store.rows.put([{ id: "f-plan", path: "bots/plan.md", kind: "file", at: 2, storageKey: `notes/${plan}.md`, noteId: plan, etag: "e" }]);
  await w.team.store.objects.put(`notes/${plan}.md`, "# Plan\n\nThe quokka plan.\n");
  // The bot's chat, and a note in its store under the shape a row's key would have.
  await run(w).value({ op: "append", chat: "texts", entries: [said("t1", "the quokka secret")] });
  await gatewayTexStore(w.env)(`bot:wsTeam:${LEDGER_BOT}`).put(`notes/${noteId(40)}.md`, "# Kept\n\nThe quokka secret.\n");
  const readers = { lin: await w.token("lin", "wsTeam", "editor", { full: false, clientId: "context_console" }), ada: await w.token("ada", "wsTeam", "owner", { clientId: "context_console" }) };
  const post = async (token, path, body) => {
    const response = await worker.fetch(new Request(`https://mcp.context.test/@wsteam${path}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) }), w.env, createWorkerCtx().ctx);
    return `${response.status} ${await response.text()}`;
  };
  const tool = async (token, name, args) => await post(token, "/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  /** The app's own routes that take a note's path. */
  const routes = (path, to) => [
    ["/files/read", { path }], ["/files/read-many", { paths: [path] }], ["/files/attachment", { note: path, leaf: "chart.png" }], ["/files/comments", { workspaceId: "wsTeam", follow: { path, mode: "subscribe" } }], ["/files/comments", { workspaceId: "wsTeam", check: { path, names: ["lin"] } }],
    ["/files/visibility", { path, visibility: "team" }], ["/files/copy", { from: path, to }], ["/files/duplicate", { path }], ["/files/write", { workspaceId: "wsTeam", path, text: "# Mine\n" }], ["/files/move", { from: path, to }], ["/files/trash", { path }],
  ];
  /** Every ordinary door, given one bot's id: its folder, the key of a note in it, and its ledger. */
  const doors = (bot) => {
    const root = `tex/bot:wsTeam:${bot}`;
    const key = `${root}/notes/${noteId(40)}.md`;
    const each = [key, `${root}/ledger/texts.json`, `/${key}`, `./${key}`, `bots/../${key}`];
    return [
      ...each.flatMap((path) => [
        ["read_note", { path }], ["read_notes", { paths: [path, "bots/plan.md"] }], ["fetch", { id: path }], ["read_file", { path: path.replace(/[a-z]+$/, "csv") }], ["related_notes", { path }],
        ["write_note", { path, content: "# Mine\n" }], ["write_note", { path, edits: [{ old: "Kept", new: "Mine" }] }], ["write_note", { path, mail: { text: "hi" } }], ["write", { path, content: "# Mine\n" }],
        ["archive_note", { path }], ["move_note", { source: path, destination: "bots/taken.md" }], ["move_note", { source: "bots/plan.md", destination: path }], ["set_visibility", { path, visibility: "team" }], ["create_link", { path }],
        ...routes(path, "bots/taken.md"),
      ]),
      ...[root, `${root}/`, `${root}/notes`, `${root}/notes/`, "tex/", "tex/bot:"].flatMap((path) => [
        ["list_notes", { prefix: path }], ["fetch", { id: path }], ["search", { query: "quokka", args: { prefix: path } }], ["search_notes", { query: "quokka", prefix: path }], ["search_notes", { grep: "quokka", prefix: path }], ["search_notes", { glob: "**/*", prefix: path }],
        ["search_notes", { glob: `${path}*` }], ["set_folder_visibility", { path, visibility: "team", dry_run: true }], ["/files/folder-notes", { folder: path }],
      ]),
      ["search", { query: "quokka" }], ["search_notes", { query: "quokka" }], ["search_notes", { grep: "quokka" }], ["search_notes", { glob: "**/*" }],
      ["list_notes", {}], ["list_changes", {}], ["orient", {}], ["/files/tree", {}], ["/files/trash-list", {}], ["/files/mail", {}],
    ];
  };
  const steady = (text) => text.replaceAll(LEDGER_BOT, "<bot>").replaceAll(noteId(77), "<bot>").replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "<at>").replace(/"?(?:took|ms|commit)"?:\s*\d+/g, "<ms>");
  // The same doors do open on a note both may read.
  for (const token of Object.values(readers)) {
    for (const [name, args] of [["read_note", { path: "bots/plan.md" }], ["fetch", { id: "bots/plan.md" }], ["search_notes", { grep: "quokka" }], ["/files/read", { path: "bots/plan.md" }]]) {
      assert.match(await (name.startsWith("/") ? post(token, name, args) : tool(token, name, args)), /quokka plan/, name);
    }
    assert.match(await tool(token, "list_notes", { prefix: "bots/" }), /bots\/plan\.md/);
  }
  w.bots.asked.length = 0;
  for (const [who, token] of Object.entries(readers)) {
    const absent = doors(noteId(77));
    for (const [index, [name, args]] of doors(LEDGER_BOT).entries()) {
      const label = `${who} ${name} ${JSON.stringify(args)}`;
      const send = async (each) => await (name.startsWith("/") ? post(token, name, each) : tool(token, name, each));
      const answer = await send(args);
      assert.doesNotMatch(answer, /quokka secret/, label);
      assert.doesNotMatch(answer, /unknown argument|takes args/, `${label}: the door was never asked`);
      assert.deepEqual(w.bots.asked, [], `${label} asked the bot's store`);
      assert.equal(steady(answer), steady(await send(absent[index][1])), `${label}: not the answer for a bot with no store`);
    }
  }
  // Each route's ask is one it takes: about a note that is there, none is a bad request.
  for (const [name, args] of [...routes("bots/plan.md", "bots/copy.md"), ["/files/folder-notes", { folder: "bots" }]]) assert.doesNotMatch(await post(readers.ada, name, args), /^400|invalid/, name);
});

test("the object and the gateway each hold a bot's chats back alone", async () => {
  const w = await world();
  await run(w).value({ op: "append", chat: "texts", entries: [said("t1", "ada's")] });
  await run(w, { who: "lin", bot: "helper", role: "editor" }).value({ op: "append", chat: "texts", entries: [said("h1", "lin's")] });
  const list = async (reader) => (await workspaceClient(w.env, "wsTeam").botStores.list({ audience: "member", groups: [], ...reader })).bots?.map((each) => each.bot);
  // The object, asked by a gateway that calls an editor an owner.
  assert.deepEqual(await list({ scope: "private", userId: "u-lin", handles: ["@lin"] }), [LIN_BOT]);
  assert.deepEqual(await list({ scope: "private", userId: "u-ada", handles: [] }), [LEDGER_BOT, LIN_BOT]);
  for (const reader of [{ userId: "u-mallory" }, {}, { userId: "u-ada", audience: "guest" }]) assert.equal(await list({ scope: "private", handles: ["@ada", "@lin"], ...reader }), undefined, JSON.stringify(reader));
  // The gateway, answered by an object that names every store.
  const everything = { served: true, bots: [{ bot: LEDGER_BOT, name: "ledger", path: CARDS[0].path, mine: false }, { bot: HIDDEN_BOT, name: "hidden", path: CARDS[1].path, mine: true }, { bot: noteId(8), name: "gone", path: null, mine: true }, { bot: LIN_BOT, name: "helper", path: CARDS[2].path, mine: true }] };
  const through = async (session) => {
    const store = withPrivacyAuthority(createMemoryStore(), { rules: RULES });
    Object.defineProperty(store, "objectReading", { value: { client: { botStores: { list: async () => everything } }, home: "object", scope: session.scope, names: [], workspaceId: "wsTeam", userId: "u-x", workspaceKind: "shared" } });
    const response = await handleBotStores(new Request("https://mcp.context.test/files/bot-stores", { method: "POST", body: "{}" }), store, { scopes: [SCOPE_READ], grantedGroups: [], workspaces: [], ...session });
    return (await response.json()).bots.map((each) => each.name);
  };
  assert.deepEqual(await through({ role: "editor", scope: "team" }), ["helper"]);
  assert.deepEqual(await through({ role: "owner", scope: "team" }), ["helper"]);
  assert.deepEqual(await through({ role: "owner", scope: "private" }), ["ledger", "hidden", "gone", "helper"]);
});

test("the download: a bad ask is refused, and a store that can't be read is never an empty one", async () => {
  const w = await world();
  const owner = await w.token("ada", "wsTeam", "owner");
  await run(w).value({ op: "append", chat: "texts", entries: [said("t1", "x")] });
  for (const body of [{ chat: "texts" }, { bot: LEDGER_BOT, after: 1 }, { bot: LEDGER_BOT, chat: "texts", after: "1" }, { bot: 7 }, { workspaceId: "wsOther" }, { bot: LEDGER_BOT, chat: "a/b" }]) {
    assert.equal((await download(w, owner, body)).status, 400, JSON.stringify(body));
  }
  w.bots.down.add(`enam:bot:wsTeam:${LEDGER_BOT}`);
  assert.equal((await download(w, owner, { bot: LEDGER_BOT, chat: "texts" })).status, 503);
  assert.equal((await download({ ...w, env: { ...w.env, BOT_STORE: undefined } }, owner, { bot: LEDGER_BOT })).status, 503);
});

test("deleting a workspace empties its bots' stores, and is asked again until every one is empty", async () => {
  const w = await world();
  await run(w).value({ op: "append", chat: "texts", entries: [said("t1", "x")] });
  await run(w, { who: "lin", bot: "helper", role: "editor" }).value({ op: "append", chat: "texts", entries: [said("h1", "y")] });
  await run(w, { ws: "wsOther", who: "mallory" }).value({ op: "append", chat: "texts", entries: [said("m1", "kept")] });
  const sql = w.team.store.sql;
  arrivedSql(sql);
  sql.exec("CREATE TABLE IF NOT EXISTS tex_place (k TEXT PRIMARY KEY, v TEXT NOT NULL)");
  sql.exec("INSERT INTO tex_place (k, v) VALUES ('arrivedAt', '1')");
  const host = texHost({ id: { name: "workspace:wsTeam" }, storage: { sql, setAlarm() {}, deleteAlarm() {} }, blockConcurrencyWhile: oneAtATime(), getWebSockets: () => [] }, w.env, { dispatch: async () => ({ next: null }) });
  const wipe = async () => (await host.fetch(new Request("https://tex-store.internal/wipe", { method: "POST", headers: { "x-tex-owner": "person:wsTeam", "x-tex-call": encodeURIComponent(JSON.stringify({ op: "wipe" })) } }))).status;
  const count = async (ws, bot) => (await gatewayTexStore(w.env)(`bot:${ws}:${bot}`).ledger.chats()).length;
  w.bots.down.add(`enam:bot:wsTeam:${LEDGER_BOT}`);
  assert.equal(await wipe(), 503);
  assert.equal(await count("wsTeam", LIN_BOT), 0, "one that fails never holds back the next");
  w.bots.down.clear();
  assert.equal(await count("wsTeam", LEDGER_BOT), 1);
  assert.equal(await wipe(), 200);
  assert.equal(await count("wsTeam", LEDGER_BOT), 0);
  assert.equal(await count("wsOther", noteId(9)), 1, "another workspace's bot is untouched");
});

/** The workspace's real object with its alarm, holding Ada's bot, whose store has one line. */
async function withAlarm(t) {
  const real = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ ok: true });
  t.after(() => { globalThis.fetch = real; });
  const bots = botNamespace();
  const { sql, transact } = durableSqlite();
  const alarms = [];
  const state = {
    id: { name: "enam:workspace:wsTeam", toString: () => "object-team" },
    storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async (at) => { alarms.push(at); }, deleteAlarm: async () => {} },
    waitUntil() {}, blockConcurrencyWhile: oneAtATime(), getWebSockets: () => [], acceptWebSocket() {}, setWebSocketAutoResponse() {},
  };
  const env = { BOT_STORE: bots, GATEWAY_SECRET: SECRET, CONTROL_PLANE_URL: "https://control.example.test" };
  const object = new WorkspaceStore(state, env);
  env.WORKSPACE_STORE = { idFromName: (name) => ({ name }), get: () => object };
  const client = workspaceClient(env, "wsTeam");
  await client.setHome("object");
  const store = object.ready();
  store.flushMirror = async () => ({ done: true });
  store.rows.pinWorkspace("wsTeam");
  const card = CARDS[0];
  store.rows.put(["areas", "bots", "bots/ada", "bots/ada/ledger"].map((path) => ({ id: `d-${path}`, path, kind: "folder", at: 1 })));
  const { etag } = await store.objects.put(`notes/${card.id}.md`, "---\nholder: Ledger\nkind: agent\nbot: ledger\nbelongs_to: \"@ada\"\n---\n# Ledger\n");
  store.rows.put([{ id: `f-${card.id}`, path: card.path, kind: "file", at: 2, storageKey: `notes/${card.id}.md`, noteId: card.id, etag }]);
  store.rows.putRules(RULES);
  store.rows.markBackfilled(1);
  store.members.put("members", [{ userId: "u-ada", personalWorkspaceId: "p-ada", role: "owner", groups: [], at: 1 }]);
  store.members.setHome("object");
  const open = () => client.botStores.open({ audience: "member", scope: "private", groups: [], userId: "u-ada", handles: ["@ada"], bot: "ledger" });
  const list = async () => (await client.botStores.list({ audience: "member", scope: "private", groups: [], userId: "u-ada", handles: ["@ada"] })).bots?.map((each) => each.bot);
  assert.equal((await open()).bot, card.id);
  const ledger = gatewayTexStore(env)(`bot:wsTeam:${card.id}`).ledger;
  await ledger.append("texts", [said("t1", "x")]);
  return { object, client, store, bots, alarms, list, chats: async () => (await ledger.chats()).length, card };
}

test("a bot's store is emptied when its card is deleted for good, and kept while the card is in the trash", async (t) => {
  const w = await withAlarm(t);
  const trashed = await w.client.write.trash({ workspaceId: "wsTeam", scope: "private", groups: [], userId: "u-ada", path: "bots/ada/ledger", actor: { role: "owner", userId: "u-ada" }, workspaceKind: "shared" });
  assert.equal(trashed.ok, true, JSON.stringify(trashed));
  await w.object.alarm();
  assert.equal(await w.chats(), 1, "in the trash");
  assert.deepEqual(await w.list(), [w.card.id], "and still taken away by the owner");
  // Another folder of the trash emptied is not this bot's.
  w.store.rows.put([{ id: "d-other", path: ".context/trash/2026-01-01T00-00-00-000Z", kind: "folder", at: 1 }, { id: "f-other", path: ".context/trash/2026-01-01T00-00-00-000Z/a.md", kind: "file", at: 1, storageKey: `notes/${noteId(50)}.md`, noteId: noteId(50), etag: "e" }]);
  assert.equal((await w.client.write.erase({ path: ".context/trash/2026-01-01T00-00-00-000Z" })).ok, true);
  assert.deepEqual(await w.list(), [w.card.id]);
  await w.object.alarm();
  assert.equal(await w.chats(), 1, "another note erased");

  const stamp = trashed.to.split("/").slice(0, 3).join("/");
  w.bots.down.add(`enam:bot:wsTeam:${w.card.id}`);
  w.alarms.length = 0;
  assert.equal((await w.client.write.erase({ path: stamp })).ok, true);
  assert.ok(w.alarms.length > 0, "the alarm is set for it");
  assert.deepEqual(await w.list(), [], "gone from the download at once");
  await w.object.alarm();
  assert.ok(w.store.erasedBotStores.wake() > Date.now(), "one out of reach is tried again later");
  w.bots.down.clear();
  assert.equal(await w.chats(), 1);
  await w.store.erasedBotStores.run();
  assert.equal(await w.chats(), 0);
  assert.equal(w.store.erasedBotStores.wake(), null);
});

test("a card that is back under its own id keeps its chats", async (t) => {
  const w = await withAlarm(t);
  w.store.sql.exec("UPDATE ws_bot_stores SET erased = 1");
  await w.store.erasedBotStores.run();
  assert.equal(await w.chats(), 1);
  assert.deepEqual(await w.list(), [w.card.id]);
});
