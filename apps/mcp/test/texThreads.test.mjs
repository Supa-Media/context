import assert from "node:assert/strict";
import { test } from "node:test";
import { world, noteId } from "./botStoreWorld.mjs";
import { callTexAction } from "../src/tools/session.js";
import { savepoints } from "./durableSqlite.mjs";
import mail from "../../../packages/shared/src/mail.cjs";

const ref = id => ({ storeId: "wsTeam", id });
const unavailable = { ok: false, code: "unavailable" };
const snapshot = { v: 1, op: "snapshot" };
const start = (intentId = "ask") => ({
  v: 1, commandId: "start-" + intentId, op: "start", origin: ref("message"), intentId,
  instructions: "Move launch to Friday", destination: { mode: "create", title: "Launch", sourceBinding: ref("texts") }
});
const target = ({ thread, requestId, revision, ownerEpoch }) => ({ thread, requestId, revision, ownerEpoch });

async function fixture() {
  const { team } = await world();
  team.store.transact = savepoints(team.store.sql);
  const session = {
    workspaceId: "wsTeam", workspaceKind: "shared", role: "owner", scope: "team",
    scopes: ["context:read", "context:write"], actorUserId: "u-ada", actorClientId: "context_bot_runner_ledger",
    workspaces: []
  };
  const store = { actor: { name: "@ada" }, objectReading: { client: team.client, home: "object", scope: "team", names: [], workspaceId: "wsTeam", userId: "u-ada" } };
  const call = async (args, override = {}) =>
    (await callTexAction({ name: "tex_threads", arguments: args }, store, { ...session, ...override })).structuredContent;
  return { team, store, session, call, save: command => call({ v: 1, op: "command", command }) };
}

test("tex_threads checks the account and the live assistant card on every access", async () => {
  const { call, save, team } = await fixture();
  assert.equal((await call(snapshot)).ok, true);
  assert.equal((await callTexAction({ name: "tex_threads", arguments: snapshot }, {}, { actorClientId: "context_bot_runner_ledger.helper" })).isError, true);
  for (const override of [{ onboarding: true }, { texChatId: "group" }, { helper: true }, { actorUserId: "another" },
    { actorClientId: "context_bot_runner_hidden" }, { actorClientId: "context_bot_runner_helper" },
    { actorClientId: "context-console" }, { actorClientId: "context_texts" }, { scopes: [] }]) {
    assert.deepEqual(await call(snapshot, override), unavailable);
  }
  assert.equal((await call({ ...snapshot, v: 2 })).code, "unsupported_version");
  assert.equal((await save(start())).ok, true);
  team.held.cards = [];
  assert.deepEqual(await save(start()), unavailable);
  assert.deepEqual(await call(snapshot), unavailable);
});

test("requests survive restart, preserve checklist history and reject stale saves", async () => {
  const { call, save } = await fixture();
  const first = await save(start());
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.deepEqual(await save(start()), first);
  assert.equal((await save({ ...start(), instructions: "other" })).code, "conflict");
  const retry = await save({ ...start(), commandId: "retry", destination: { ...start().destination, title: "other" } });
  assert.deepEqual(retry.value.request, first.value.request);
  const thread = first.value.thread.ref;
  const other = await save({ ...start("other"), destination: { mode: "reuse", thread } });
  const status = { v: 1, op: "thread_status", target: target(first.value.request), commandId: "save",
    expectedChecklistRevision: 0, items: [{ id: "1", text: "Copy approved", state: "done" }] };
  const saved = await save(status);
  assert.equal(saved.value.request.revision, first.value.request.revision);
  assert.equal((await save({ ...status, commandId: "old" })).code, "stale");
  const pause = await save({ v: 1, commandId: "pause", op: "pause", target: status.target, reason: "wait" });
  assert.equal(pause.value.request.state, "paused");
  const restart = await save({ v: 1, commandId: "restart", op: "restart", target: target(pause.value.request), reason: "continue" });
  assert.deepEqual(restart.value.request.checklist.items, status.items);
  assert.equal(restart.value.request.state, "active");
  assert.equal((await save({ ...status, commandId: "late", expectedChecklistRevision: 1 })).code, "stale");
  const history = (await call({ v: 1, op: "history", thread, after: 1 })).value;
  assert.deepEqual(history.events.map(event => event.sequence), [2, 3, 4, 5]);
  assert.deepEqual(history.requests.find(r => r.requestId === other.value.request.requestId), other.value.request);
  assert.deepEqual(history.versions[1].checklist.items, status.items);
  assert.deepEqual(await call({ v: 1, op: "history", thread: { ...thread, storeId: "wsOther" } }), unavailable);
});

test("project mail stays the source and revocation hides even prior receipts", async () => {
  const { call, save, team } = await fixture();
  const at = "2026-12-19T12:00:00.000Z";
  const text = mail.appendMail("", { at, from: "@ada", to: "ledger", text: "Friday", topic: "Launch" });
  const key = "notes/" + noteId(8) + ".md";
  team.store.objects.put(key, new TextEncoder().encode(text.changes[0].insert), {});
  team.store.rows.put([{ id: "mail", kind: "file", path: "projects/launch/mail.md", at: 4, storageKey: key, noteId: noteId(8), etag: "e" }]);
  team.store.rows.putRules({ etag: "m.2", accessVersion: 2, folders: [{ prefix: "bots", visibility: "team" }, { prefix: "projects", visibility: "team" }], notes: [] });
  const found = await call(snapshot);
  const thread = found.value.threads[0].ref;
  const command = { ...start(), origin: ref(noteId(8) + ":" + Date.parse(at)), destination: { mode: "reuse", thread } };
  assert.equal((await save(command)).ok, true);
  assert.equal((await call({ v: 1, op: "history", thread })).value.events[0].source.id, command.origin.id);
  team.store.rows.remove(["mail"], 7);
  assert.deepEqual(await call({ v: 1, op: "history", thread }), unavailable);
  assert.deepEqual(await save(command), unavailable);
  assert.deepEqual((await call(snapshot)).value.threads, []);
});

test("50 independent requests, redirect one twice, then stop and reject late edits", async () => {
  const { save, call } = await fixture();
  const all = [];
  for (let i = 0; i < 50; i++) all.push((await save(start(String(i)))).value.request);
  const revise = (id, request, instructions) => {
    const origin = ref("chat-" + id);
    return call({ v: 1, op: "command", origin, command: {
      v: 1, op: "revise", commandId: id, target: target(request), source: origin, instructions
    } });
  };
  const before = all[16];
  const first = await revise("r1", before, "Move to Friday, keep copy");
  const second = await revise("r2", first.value.request, "Move to Monday, keep copy");
  const stop = await save({ v: 1, commandId: "stop", op: "cancel", target: target(second.value.request), reason: "stop" });
  assert.equal(stop.value.request.state, "cancelled");
  assert.equal((await revise("late", before, "Thursday")).code, "stale");
  all[16] = stop.value.request;
  const { requests } = (await call({ ...snapshot, activeOnly: true })).value;
  assert.equal(requests.length, 50);
  for (const r of all) assert.deepEqual(requests.find(row => row.requestId === r.requestId), r);
});

test("a failed receipt rolls back the event and request, then one retry lands", async () => {
  const { team, save, call } = await fixture();
  assert.deepEqual((await call(snapshot)).value.requests, []);
  const sql = team.store.sql;
  const exec = sql.exec;
  sql.exec = (statement, ...args) => {
    if (statement.includes("INSERT INTO ws_thread_commands")) throw new Error("save failed");
    return exec.call(sql, statement, ...args);
  };
  try {
    assert.equal((await save(start())).code, "uncertain");
  } finally {
    sql.exec = exec;
  }
  assert.deepEqual((await call(snapshot)).value.requests, []);
  const retry = await save(start());
  assert.equal(retry.value.event.sequence, 1);
  assert.deepEqual(await save(start()), retry);
});

test("personal Tex can target a reachable workspace, but private bot records never follow the link", async () => {
  const { store, session, save, call } = await fixture();
  const bot = await save(start());
  const personal = { ...session, actorClientId: "context_texts", workspaceKind: "personal", workspaceId: "home",
    workspaces: [...session.workspaces, { workspaceId: "wsTeam", slug: "team", role: "owner" }] };
  store.openContext = async name => {
    assert.equal(name, "@team");
    return { session: { ...session, actorClientId: personal.actorClientId }, store };
  };
  assert.deepEqual(await call({ ...snapshot, storeId: "not-a-member" }, personal), unavailable);
  assert.deepEqual(await call({ op: "history", v: 1, thread: bot.value.thread.ref }, personal), unavailable);
  assert.deepEqual((await call({ ...snapshot, storeId: "wsTeam" }, personal)).value.requests, []);
  assert.deepEqual(await call({ v: 1, op: "command", command: start() }, personal), unavailable);
});

test("a personal owner can redirect one explicitly selected bot, with fresh card and source checks", async () => {
  const { team, store, session, save, call } = await fixture();
  const first = await save(start());
  const personal = { ...session, actorClientId: "context_texts", workspaceKind: "personal", workspaceId: "home",
    workspaces: [...session.workspaces, { workspaceId: "wsTeam", slug: "team", role: "owner" }] };
  store.openContext = async () => ({ session: { ...session, actorClientId: personal.actorClientId }, store });
  const search = { ...snapshot, storeId: "wsTeam", ownedBot: "ledger" };
  const origin = { storeId: "home", id: "message-22" };
  assert.deepEqual(await call(search), unavailable);
  assert.deepEqual(await call({ ...search, ownedBot: "missing" }, personal), unavailable);
  assert.equal((await call(search, personal)).value.requests.length, 1);
  const redirect = { v: 1, op: "command", ownedBot: "ledger", origin,
    command: { v: 1, commandId: "change", op: "revise", source: origin,
      instructions: "Move to Friday", target: target(first.value.request) } };
  const changed = await call(redirect, personal);
  assert.equal(changed.value.request.revision, first.value.request.revision + 1);
  assert.deepEqual(changed.value.request.replyTo, first.value.request.replyTo);
  assert.deepEqual(await call(redirect, personal), changed);
  team.held.cards = [];
  assert.deepEqual(await call(redirect, personal), unavailable);
});

test("bot request wakes survive eviction, retry privately and clear only the acknowledged generation", async () => {
  const { texBatch } = await import("../src/workspaceStore/texBatch.js");
  const { team: { store }, call, save } = await fixture();
  let armed = 0;
  const delivered = [];
  const open = () => texBatch(store, { tell: () => assert.fail("public delivery"), arm: () => { armed++; } });
  store.texBatch = open();
  store.notifyThread = async notice => { delivered.push(notice); return delivered.length > 1; };
  const before = Date.now();
  const first = (await save(start())).value;
  const { thread, requestId } = first.request;
  const ack = ticket => ({ v: 1, op: "ack", ticket, thread, requestId });
  assert.equal(armed, 1);
  store.texBatch = open();
  const due = store.texBatch.wake();
  assert.ok(due >= before + 120000);
  await store.texBatch.run(due - 1);
  assert.equal(delivered.length, 0);
  await store.texBatch.run(due);
  assert.equal(delivered[0].ticket, first.event.eventId);
  assert.deepEqual(delivered[0].thread, thread);
  assert.equal(delivered[0].bot, "ledger");
  assert.equal(delivered[0].userId, "u-ada");
  assert.equal(delivered[0].requestId, requestId);
  assert.equal(delivered[0].instructions, undefined);
  assert.ok(store.texBatch.wake() > due);
  const next = (await save({ v: 1, op: "pause", commandId: "hold", target: target(first.request), reason: "wait" })).value;
  assert.equal((await call(ack(first.event.eventId))).code, "stale");
  const again = store.texBatch.wake();
  await store.texBatch.run(again);
  assert.equal(delivered.length, 2);
  assert.equal(delivered[1].ticket, next.event.eventId);
  assert.equal(store.texBatch.wake(), again + 600000);
  assert.equal((await call(snapshot)).value.requests[0].pendingEventId, next.event.eventId);
  assert.deepEqual(await call(ack(next.event.eventId), { scopes: ["context:read"] }), unavailable);
  assert.equal((await call(ack(next.event.eventId))).ok, true);
  assert.equal(store.texBatch.wake(), null);
  assert.equal((await call(snapshot)).value.requests[0].pendingEventId, undefined);
});

test("matching by origin spans pages, source erasure and wipe remove private wakes", async () => {
  const { team: { store }, call, save } = await fixture();
  const { eraseThreads, wipeThreads } = await import("../src/workspaceStore/threadRetention.js");
  const { threadDue } = await import("../src/workspaceStore/threadNotifications.js");
  for (let i = 0; i < 51; i++) await save(start(String(i)));
  const page = await call({ ...snapshot, forOrigin: ref("message") });
  assert.equal(page.value.matching.length, 51);
  assert.equal(page.value.requests.length, 50);
  assert.deepEqual((await call({ ...snapshot, forOrigin: ref("other") })).value.matching, []);
  const { botId } = JSON.parse(store.sql.exec("SELECT destination FROM ws_thread_notifications LIMIT 1").toArray()[0].destination);
  eraseThreads(store.sql, [{ noteId: botId }]);
  assert.equal(threadDue(store.sql), null);
  await save(start("after"));
  assert.ok(threadDue(store.sql));
  wipeThreads(store.sql);
  assert.equal(threadDue(store.sql), null);
});
