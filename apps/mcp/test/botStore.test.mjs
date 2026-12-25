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
 * 11. A bot's key opened by its own workspace's store: `texKeyDoors.test.mjs` fails (`read_file` asked the bot's object).
 * 12. The erase's mark dropped, or its alarm: "emptied when its card is deleted for good" fails; the mark made for every
 *     erase: the same case fails.
 * 13. `run` empties without looking for the card: "a card that is back under its own id" fails.
 *
 * Another workspace's bot key, and a group chat's own turn, are in `oneKindOfBot.test.mjs`.
 */

import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

import { BotStore } from "../src/botStore.js";
import { handleBotStores } from "../src/live/botStoresRoute.js";
import { SCOPE_READ } from "../src/session.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { callTexStore, gatewayTexStore, texStoreStub } from "../src/texStore/wire.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { texHost } from "../src/workspaceStore/texHost.js";
import { arrivedSql, durableSql, oneAtATime } from "./texStoreFixture.mjs";
import { durableSqlite } from "./durableSqlite.mjs";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { CARDS, HIDDEN_BOT, LEDGER_BOT, LIN_BOT, NONE, RULES, SECRET, botNamespace, download, noteId, run, said, world } from "./botStoreWorld.mjs";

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

test("deleting a workspace has Tex forget its person's own work list, asked again until Tex says so", async () => {
  const w = await world();
  await run(w).value({ op: "append", chat: "texts", entries: [said("t1", "x")] });
  const sql = w.team.store.sql;
  arrivedSql(sql);
  sql.exec("CREATE TABLE IF NOT EXISTS tex_place (k TEXT PRIMARY KEY, v TEXT NOT NULL)");
  sql.exec("INSERT INTO tex_place (k, v) VALUES ('arrivedAt', '1')");
  const told = [];
  let answer = async () => { throw new Error("not up"); };
  const TEXTING = { botForget: async (asked) => (told.push(asked), asked.person === undefined ? { ok: true } : await answer()) };
  const host = texHost({ id: { name: "workspace:wsTeam" }, storage: { sql, setAlarm() {}, deleteAlarm() {} }, blockConcurrencyWhile: oneAtATime(), getWebSockets: () => [] }, { ...w.env, TEXTING }, { dispatch: async () => ({ next: null }) });
  const ask = async (op, owner = "person:wsTeam") => (await host.fetch(new Request(`https://tex-store.internal/${op}`, { method: "POST", headers: { "x-tex-owner": owner, "x-tex-call": encodeURIComponent(JSON.stringify({ op })) } }))).status;
  await ask("list");
  assert.equal(await ask("wipe", "person:wsOther"), 400);
  assert.deepEqual(told, [], "only this person's own deletion");
  for (const failing of [answer, async () => null, async () => ({ ok: false, left: 0 })]) {
    answer = failing;
    assert.equal(await ask("wipe"), 503);
  }
  assert.deepEqual(told.splice(0), [{ workspaceId: "wsTeam", botId: LEDGER_BOT }, ...Array(3).fill({ person: { workspaceId: "wsTeam" } })], "the bot never waits for the person");
  answer = async () => ({ ok: true, left: 2 });
  assert.equal(await ask("wipe"), 200, "runs Tex goes on stopping by itself are not waited for");
  assert.deepEqual(told, [{ person: { workspaceId: "wsTeam" } }]);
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
