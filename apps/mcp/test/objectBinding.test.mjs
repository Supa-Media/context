// A request's binding from its workspace's object (`store/objectBinding.js`, `workspaceStore/bindingRows.js`,
// `workspaceStore/bindingSeal.js`): one object call instead of the control plane's `/gateway/binding`, and every
// way it must refuse and ask the control plane instead: another workspace's sealed binding, another secret, a
// removed member, a guest or chat reader, a workspace whose keying is unknown or contradicted, a change still behind, a stale copy, and a change made
// while the control plane was being asked.
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { bindingRows } from "../src/workspaceStore/bindingRows.js";
import { workspaceMarks } from "../src/workspaceStore/marks.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { openBinding, sealBinding } from "../src/workspaceStore/bindingSeal.js";
import { FRESH_MS, SERVE_STALE_MS, openedFromObject } from "../src/store/objectBinding.js";
import { READS_AS_CHAT, READS_AS_GUEST } from "../src/privacy/engine.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

function durableSql() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query, ...binds) {
      const statement = db.prepare(query);
      if (/^\s*SELECT/i.test(query)) {
        const all = statement.all(...binds);
        return { toArray: () => all };
      }
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
}

function namespace() {
  const objects = new Map();
  return {
    stores: objects,
    idFromName: (name) => ({ name }),
    get(id) {
      if (!objects.has(id.name)) {
        const sql = durableSql();
        const store = { objects: texObjects(sql), rows: workspaceRows(sql), members: workspaceMembers(sql), binding: bindingRows(sql), marks: workspaceMarks(sql) };
        objects.set(id.name, { store, fetch: (request) => serveWorkspaceStore(store, request) });
      }
      return objects.get(id.name);
    },
  };
}

const SECRET = "gateway-secret-for-tests-only-0123456789";
const RULES = { etag: "m.1", accessVersion: 1, folders: [{ prefix: "", visibility: "team" }], notes: [] };
const MEMBER = { userId: "user_a", personalWorkspaceId: "ws_pa", role: "editor", groups: [], at: 1 };

function answerFor(workspaceId, extra = {}) {
  return {
    binding: {
      workspaceId,
      provider: "r2",
      bucket: `bucket-${workspaceId}`,
      accessKeyId: `key-${workspaceId}`,
      secretAccessKey: `secret-${workspaceId}`,
      capabilities: { conditionalWrite: true },
      notesHome: "object",
      status: "active",
    },
    searchIndex: null,
    meaningIndex: null,
    encryptionKey: null,
    rotation: null,
    noteCap: 1000,
    managedEncryption: null,
    privacy: RULES,
    idLayout: "keys",
    keyed: true,
    ...extra,
  };
}

/** A workspace whose object holds its notes and decides access, with `user_a` a member. */
async function world({ workspaceId = "ws_one", behind = false } = {}) {
  const ns = namespace();
  const env = { WORKSPACE_STORE: ns, GATEWAY_SECRET: SECRET };
  const client = workspaceClient(env, workspaceId);
  await client.setHome("object");
  await client.setEncryption("none");
  await client.rules.put(RULES, "member");
  const object = ns.get(ns.idFromName(`workspace:${workspaceId}`));
  object.store.members.put("members", [MEMBER]);
  object.store.members.setHome("object");
  const calls = { binding: 0, behind: 0 };
  const controlPlane = {
    behind,
    /** What the control plane's answer carries beyond the plain one: a data key, managed encryption. */
    extra: {},
    objectBehind: async () => {
      calls.behind += 1;
      return controlPlane.behind;
    },
    getStorageBinding: async () => {
      calls.binding += 1;
      return answerFor(workspaceId, controlPlane.extra);
    },
  };
  const session = { workspaceId, actorUserId: "user_a", scope: "team", grantedGroups: [], accessToken: "token" };
  return { ns, env, client, object, controlPlane, calls, session, workspaceId };
}

/** What `sessionStore.js` does: the object first, else the control plane, then kept. */
async function open(w, session = w.session, now = Date.now) {
  const first = await openedFromObject(session, w.env, w.controlPlane, { now });
  if (first.opened !== null) return { source: "object", opened: first.opened, reason: first.reason, refresh: first.refresh };
  const opened = await w.controlPlane.getStorageBinding();
  const kept = typeof first.keep === "function" ? await first.keep(opened) : null;
  return { source: "control_plane", opened, reason: first.reason, kept };
}

test("the owner's zone the control plane said is kept in the sealed copy; a copy sealed before it says nothing", { skip }, async () => {
  const w = await world();
  w.controlPlane.extra = { ownerTimeZone: "America/Chicago" };
  assert.equal((await open(w)).source, "control_plane");
  const second = await open(w);
  assert.equal(second.source, "object");
  assert.equal(second.opened.ownerTimeZone, "America/Chicago");

  // An owner with no zone is null, said, and kept as said.
  const none = await world({ workspaceId: "ws_no_zone" });
  none.controlPlane.extra = { ownerTimeZone: null };
  await open(none);
  assert.equal((await open(none)).opened.ownerTimeZone, null);

  // A copy kept from an answer without the field (an older control plane, or sealed before this): not known, so the
  // store asks `/gateway/time-zone` as before (`http/routing.js`).
  const older = await world({ workspaceId: "ws_older" });
  await open(older);
  const served = await open(older);
  assert.equal(served.source, "object");
  assert.equal(served.opened.ownerTimeZone, undefined);
});

test("the second request opens its binding from the object, with the object's rules and no control-plane binding call", { skip }, async () => {
  const w = await world();
  const first = await open(w);
  assert.equal(first.source, "control_plane");
  assert.equal(first.reason, "none_kept");
  assert.deepEqual(first.kept, { kept: true, reason: null });
  const second = await open(w);
  assert.equal(second.source, "object");
  assert.equal(w.calls.binding, 1, "the control plane's binding was asked once, for the first request only");
  assert.deepEqual(second.opened.binding, answerFor("ws_one").binding);
  assert.deepEqual(second.opened.privacy, RULES);
  assert.equal(second.opened.idLayout, "keys");
  assert.equal(second.opened.noteCap, 1000);
  assert.equal(second.opened.keyed, true);
});

test("the object keeps only sealed text: no credential is readable in its storage", { skip }, async () => {
  const w = await world();
  await open(w);
  const kept = w.object.store.binding.get();
  assert.match(kept.sealed, /^v1\./);
  assert.equal(kept.sealed.includes("secret-ws_one"), false);
  assert.equal(Buffer.from(kept.sealed.split(".")[2], "base64url").toString("latin1").includes("secret-ws_one"), false);
  const value = await openBinding(kept.sealed, { secret: SECRET, workspaceId: "ws_one" });
  assert.equal(value.binding.secretAccessKey, "secret-ws_one");
  assert.equal("privacy" in value, false, "the rules are read live from the object, never from the kept copy");
});

test("ATTACK: another workspace's sealed binding copied into this object does not open, and the control plane is asked", { skip }, async () => {
  const w = await world();
  await open(w);
  const theirs = await sealBinding(answerFor("ws_two"), { secret: SECRET, workspaceId: "ws_two" });
  const { epoch } = w.object.store.binding.get();
  w.object.store.binding.put({ sealed: theirs, at: Date.now(), epoch });
  const next = await open(w);
  assert.equal(next.source, "control_plane");
  assert.equal(next.reason, "seal_refused");
  assert.equal(next.opened.binding.workspaceId, "ws_one");
});

test("ATTACK: a binding sealed for this workspace that names another inside is refused", { skip }, async () => {
  const w = await world();
  await open(w);
  const forged = await sealBinding(answerFor("ws_two"), { secret: SECRET, workspaceId: "ws_one" });
  const { epoch } = w.object.store.binding.get();
  w.object.store.binding.put({ sealed: forged, at: Date.now(), epoch });
  const next = await open(w);
  assert.equal(next.source, "control_plane");
  assert.equal(next.reason, "kept_not_usable");
});

test("ATTACK: a binding sealed under another secret does not open", { skip }, async () => {
  const w = await world();
  await open(w);
  const other = await sealBinding(answerFor("ws_one"), { secret: "another-secret-entirely-0123456789", workspaceId: "ws_one" });
  const { epoch } = w.object.store.binding.get();
  w.object.store.binding.put({ sealed: other, at: Date.now(), epoch });
  assert.equal((await open(w)).reason, "seal_refused");
});

test("ATTACK: a removed member gets neither the rules nor the sealed binding, and the control plane decides", { skip }, async () => {
  const w = await world();
  await open(w);
  assert.equal((await open(w)).source, "object");
  w.object.store.members.remove("members", ["user_a"], 2);
  const raw = await w.client.open("user_a");
  assert.equal(raw.member, false);
  assert.equal(raw.rules, null);
  assert.equal(raw.binding, null);
  const next = await open(w);
  assert.equal(next.source, "control_plane");
  assert.equal(next.reason, "not_a_member");
  assert.equal(next.kept, null, "nothing is kept for a reader who is not a member");
  const stranger = await w.client.open("user_x");
  assert.equal(stranger.binding, null);
});

test("where the control plane still decides access, the object answers no binding to anybody", { skip }, async () => {
  const w = await world();
  await open(w);
  w.object.store.members.setHome("convex");
  const raw = await w.client.open("user_a");
  assert.equal(raw.member, false);
  assert.equal(raw.binding, null);
  assert.equal((await open(w)).reason, "access_not_in_object");
});

test("ATTACK: a chat with no known names, Tex's setup read off its pin and a session naming nobody are never served from the object", { skip }, async () => {
  const w = await world();
  await open(w);
  const cases = [
    [{ ...w.session, grantedGroups: [READS_AS_CHAT, "@crew"] }, "chat_names_unknown"],
    // Tex's setup read is its own question of the pin's object (`objectBindingSetupRead.test.mjs`): never a session that is not Tex's, or not the pin.
    [{ ...w.session, setupRead: true }, "setup_read_client"],
    [{ ...w.session, setupRead: true, actorClientId: "context_texts", role: "member", workspaceSlug: "someone" }, "setup_read_not_pin"],
    [{ ...w.session, actorUserId: undefined }, "no_reader"],
    [{ ...w.session, scope: "public" }, "no_scope"],
  ];
  for (const [session, reason] of cases) {
    const answer = await openedFromObject(session, w.env, w.controlPlane);
    assert.equal(answer.opened, null);
    assert.equal(answer.reason, reason);
    assert.equal(answer.keep, undefined, `nothing kept for ${reason}`);
  }
});

test("a change still coming (an open mark in the object) sends the request to the control plane, which is not asked otherwise", { skip }, async () => {
  const w = await world();
  await open(w);
  const served = await open(w);
  assert.equal(served.source, "object");
  assert.equal(w.calls.behind, 0, "the control plane is not asked whether the object is behind");
  // A writer that may narrow opened a mark and its push never came: the object answers behind after its wait.
  w.object.store.marks.open("mark-behind-01");
  const next = await open(w);
  assert.equal(next.source, "control_plane");
  assert.equal(next.reason, "behind");
  assert.equal(w.calls.behind, 0);
});

test("switched back on, the control plane's behind question is asked beside the object again", { skip }, async () => {
  const w = await world();
  w.env.OBJECT_BEHIND_FROM_CONTROL_PLANE = "on";
  await open(w);
  assert.equal((await open(w)).source, "object");
  w.controlPlane.behind = true;
  const next = await open(w);
  assert.equal(next.reason, "behind");
  w.controlPlane.objectBehind = async () => {
    throw new Error("down");
  };
  assert.equal((await open(w)).reason, "behind", "a behind question that fails reads as behind");
  assert.ok(w.calls.behind >= 1);
});

const DATA_KEY = { current: "g2", keys: { g1: "data-key-one", g2: "data-key-two" } };

test("a keyed workspace's data key is kept in the seal and served from the object, never readable in its storage", { skip }, async () => {
  const w = await world();
  await w.client.setEncryption("keyed");
  w.controlPlane.extra = { encryptionKey: DATA_KEY, managedEncryption: { mode: "encrypted" } };
  const first = await open(w);
  assert.equal(first.reason, "none_kept");
  assert.deepEqual(first.kept, { kept: true, reason: null });
  const second = await open(w);
  assert.equal(second.source, "object");
  assert.deepEqual(second.opened.encryptionKey, DATA_KEY);
  assert.deepEqual(second.opened.managedEncryption, { mode: "encrypted" });
  const sealed = w.object.store.binding.get().sealed;
  for (const plain of ["data-key-one", "data-key-two"]) {
    assert.equal(sealed.includes(plain), false);
    assert.equal(Buffer.from(sealed.split(".")[2], "base64url").toString("latin1").includes(plain), false);
  }
});

test("ATTACK: a keyed workspace answered with no key (a key that would not open) is never kept or served", { skip }, async () => {
  const w = await world();
  await w.client.setEncryption("keyed");
  const first = await open(w);
  assert.deepEqual(first.kept, { kept: false, reason: "not_keepable" });
  assert.equal((await open(w)).source, "control_plane");
  // A copy kept while the workspace was unkeyed is not served once the object says it is keyed.
  const v = await world({ workspaceId: "ws_two" });
  await open(v);
  await v.client.setEncryption("keyed");
  assert.equal((await open(v)).reason, "kept_not_usable");
});

test("ATTACK: an unkeyed workspace answered with a key is never kept", { skip }, async () => {
  const w = await world();
  w.controlPlane.extra = { encryptionKey: DATA_KEY };
  assert.deepEqual((await open(w)).kept, { kept: false, reason: "not_keepable" });
});

test("a workspace whose object does not know its keying, or whose notes are not in the object, always asks", { skip }, async () => {
  const w = await world();
  w.object.store.rows.encryption = () => null;
  assert.equal((await open(w)).reason, "encryption_unknown");
  assert.equal((await open(w)).reason, "encryption_unknown");
  const v = await world({ workspaceId: "ws_two" });
  await open(v);
  await v.client.setHome("dual");
  assert.equal((await open(v)).reason, "notes_not_in_object");
});

test("a binding older than FRESH_MS is served from the object and refreshed behind, and stale past SERVE_STALE_MS", { skip }, async () => {
  const w = await world();
  await open(w);
  // A clock the test can move: `now` is what the gateway reads, and a refresh stamps the moment it is called.
  const clock = { shift: 0 };
  const now = () => Date.now() + clock.shift;
  clock.shift = FRESH_MS + 1;
  const served = await open(w, w.session, now);
  assert.equal(served.source, "object");
  assert.equal(served.reason, "stale_served");
  assert.equal(typeof served.refresh, "function");
  assert.equal(w.calls.binding, 1, "the control plane is not asked for a copy that is served");
  clock.shift = 0;
  assert.deepEqual(await served.refresh(answerFor("ws_one")), { kept: true, reason: null });
  const fresh = await open(w);
  assert.equal(fresh.source, "object");
  assert.equal(fresh.reason, null);
  // A refresh stamped 5 min ahead of the clock is not trusted: the control plane is asked, and keeps its answer again.
  clock.shift = 5 * 60 * 1000;
  assert.deepEqual(await served.refresh(answerFor("ws_one")), { kept: true, reason: null });
  clock.shift = 0;
  const ahead = await open(w);
  assert.equal(ahead.source, "control_plane");
  assert.equal(ahead.reason, "stale", "a copy stamped ahead of the clock is not trusted");
  assert.equal(ahead.kept.kept, true);
  // Past SERVE_STALE_MS the copy is not served at all.
  clock.shift = SERVE_STALE_MS + 1;
  const old = await open(w, w.session, now);
  assert.equal(old.source, "control_plane");
  assert.equal(old.reason, "stale");
  assert.equal(old.kept.kept, true);
  assert.equal(w.calls.binding, 3);
});

test("ATTACK: a temporary credential is never served past FRESH_MS, and the control plane is asked", { skip }, async () => {
  const w = await world();
  w.controlPlane.extra = { binding: { ...answerFor("ws_one").binding, sessionToken: "temp-token" } };
  const first = await open(w);
  assert.equal(first.reason, "none_kept");
  assert.deepEqual(first.kept, { kept: true, reason: null });
  const later = () => Date.now() + FRESH_MS + 1;
  const next = await open(w, w.session, later);
  assert.equal(next.source, "control_plane");
  assert.equal(next.reason, "stale");
  assert.equal(next.kept.kept, true);
  assert.equal(w.calls.binding, 2);
});

test("a clear while the control plane was being asked: the answer read before it is not kept", { skip }, async () => {
  const w = await world();
  const first = await openedFromObject(w.session, w.env, w.controlPlane);
  assert.equal(first.reason, "none_kept");
  // The control plane changed the binding and its push cleared the object's copy after the epoch was read.
  await w.client.binding.clear();
  const kept = await first.keep(answerFor("ws_one"));
  assert.deepEqual(kept, { kept: false, reason: "epoch_moved" });
  assert.equal(w.object.store.binding.get().sealed, null);
});

test("a clear drops the kept binding, and the next request asks the control plane", { skip }, async () => {
  const w = await world();
  await open(w);
  assert.equal((await open(w)).source, "object");
  await w.client.binding.clear();
  const next = await open(w);
  assert.equal(next.reason, "none_kept");
  assert.equal(w.calls.binding, 2);
});

test("an answer carrying a key the object does not expect, a rotation, managed encryption moving, or a behind mark is never kept", { skip }, async () => {
  for (const extra of [
    { encryptionKey: { current: "g1", keys: { g1: "k" } } },
    { rotation: { fromGeneration: "g1", toGeneration: "g2" } },
    { managedEncryption: { mode: "migrating" } },
    { managedEncryption: { mode: "decrypting" } },
    { binding: { ...answerFor("ws_one").binding, notesBehind: true } },
    { binding: { ...answerFor("ws_one").binding, notesHome: "dual" } },
    { binding: { ...answerFor("ws_one").binding, workspaceId: "ws_two" } },
  ]) {
    const w = await world();
    const first = await openedFromObject(w.session, w.env, w.controlPlane);
    const kept = await first.keep({ ...answerFor("ws_one"), ...extra });
    assert.deepEqual(kept, { kept: false, reason: "not_keepable" }, JSON.stringify(extra));
    assert.equal(w.object.store.binding.get().sealed, null);
  }
});

test("switched off, the object is never asked", { skip }, async () => {
  const w = await world();
  await open(w);
  const answer = await openedFromObject(w.session, { ...w.env, BINDING_FROM_OBJECT: "off" }, w.controlPlane);
  assert.equal(answer.reason, "switched_off");
});

test("the object refuses a put that is not a sealed binding", { skip }, async () => {
  const w = await world();
  await assert.rejects(() => w.client.binding.put({ sealed: "plain text", at: Date.now(), epoch: 0 }));
  await assert.rejects(() => w.client.binding.put({ sealed: "v1.a.b", at: Date.now(), epoch: -1 }));
  await assert.rejects(() => w.client.binding.put({ sealed: `v1.a.${"b".repeat(70_000)}`, at: Date.now(), epoch: 0 }));
});

test("ATTACK: the control plane's door refuses ws.open and ws.binding.put, and lets a clear through", { skip }, async () => {
  const { handleWorkspaceStoreDoor } = await import("../src/workspaceStore/door.js");
  const w = await world();
  await open(w);
  const door = async (op, fields = {}) =>
    await handleWorkspaceStoreDoor(
      new Request("https://gateway.test/internal/workspace-store", {
        method: "POST",
        headers: { Authorization: `Bearer ${SECRET}`, "x-workspace-ticket": "ticket", "x-tex-call": encodeURIComponent(JSON.stringify({ op })) },
        body: JSON.stringify(fields),
      }),
      w.env,
      { controlPlane: { openTexStoreTicket: async () => ({ workspaceId: "ws_one", owners: [] }) } },
    );
  assert.equal((await door("ws.open", { userId: "user_a" })).status, 403);
  assert.equal((await door("ws.binding.put", { sealed: "v1.a.b", at: Date.now(), epoch: 0 })).status, 403);
  assert.notEqual(w.object.store.binding.get().sealed, null);
  const cleared = await door("ws.binding.clear");
  assert.equal(cleared.status, 200);
  assert.equal(w.object.store.binding.get().sealed, null);
});

test("an open served from the object says how it answered: how long it waited for a mark's push", { skip }, async () => {
  const w = await world();
  await open(w);
  const served = await openedFromObject(w.session, w.env, w.controlPlane);
  assert.equal(served.source, "object");
  assert.equal(served.wake.cold, false, "the test object is not a woken instance");
  assert.equal(typeof served.wake.waitedMs, "number");
});

// 2026-11-20 (Dev2: no note read or save needs Convex): a guest, a Tex guest chat and a group chat's turn open their
// binding from the object too, each by its own rules there, never a member's. Sabotage: answer `rules:
// store.rows.rules("member")` for a guest in bindingRows.js and the first assertion on `privacy` fails.
const GUEST_RULES = { etag: "g.1", accessVersion: 1, folders: [{ prefix: "", visibility: "private" }, { prefix: "open", visibility: "team" }, { prefix: "crew", visibility: "@#crew-home" }], notes: [] };

test("a guest's and a chat's binding comes from the object with their own rules, and a group chat's turn with a member's", { skip }, async () => {
  const w = await world();
  await w.client.rules.put(GUEST_RULES, "guest");
  await open(w);
  const guest = await openedFromObject({ ...w.session, grantedGroups: [READS_AS_GUEST] }, w.env, w.controlPlane);
  assert.equal(guest.source, "object");
  assert.deepEqual(guest.opened.privacy.folders, GUEST_RULES.folders);
  const chat = await openedFromObject({ ...w.session, grantedGroups: [READS_AS_CHAT, "#crew-home"], chatNames: ["#crew-home"] }, w.env, w.controlPlane);
  assert.equal(chat.source, "object");
  assert.deepEqual(chat.opened.privacy.folders, [{ prefix: "", visibility: "private" }, { prefix: "open", visibility: "private" }, { prefix: "crew", visibility: "team" }]);
  const turn = await openedFromObject({ ...w.session, texChatId: "a".repeat(64) }, w.env, w.controlPlane);
  assert.equal(turn.source, "object");
  assert.deepEqual(turn.opened.privacy, RULES);
  assert.equal(w.calls.binding, 1, "only the first request asked the control plane");
});

test("ATTACK: a guest is never served where the object holds no guest rules, and the switch sends guests back", { skip }, async () => {
  const w = await world();
  await open(w);
  const guest = { ...w.session, grantedGroups: [READS_AS_GUEST] };
  const refused = await openedFromObject(guest, w.env, w.controlPlane);
  assert.equal(refused.opened, null);
  assert.equal(refused.reason, "reader_refused");
  const raw = await w.client.open("user_a", { audience: "guest" });
  assert.equal(raw.rules, null);
  assert.equal(raw.binding, null, "no rules, no binding");
  await w.client.rules.put(GUEST_RULES, "guest");
  assert.equal((await openedFromObject(guest, w.env, w.controlPlane)).source, "object");
  assert.equal((await openedFromObject(guest, { ...w.env, GUEST_FROM_OBJECT: "off" }, w.controlPlane)).reason, "not_member_audience");
  // Where the control plane still decides access, nobody is served, guests included.
  w.object.store.members.setHome("convex");
  assert.equal((await w.client.open("user_a", { audience: "guest" })).binding, null);
});

/**
 * A request that had to ask the control plane opens its store from that answer without waiting for it to be kept
 * (`sessionStore.js` `openBinding`, 2026-11-24): the seal and `ws.binding.put` run beside the request, through its
 * door to `waitUntil`, and the next request still opens from the object. Sabotage: awaiting the keep again before
 * returning failed this test (the open waited on the held put).
 */
test("a control-plane open is not held up by keeping its answer, and the answer is still kept", { skip }, async () => {
  const { storeForSession } = await import("../src/session.js");
  const w = await world();
  // The id layer's hooks a keyed store is built with; nothing here reads or writes a note.
  for (const name of ["noteIdLookup", "noteIdWrote", "noteIdAdopt", "noteIdRemoved"]) w.controlPlane[name] = async () => null;
  // A bucket the store can be built over; nothing reaches it.
  w.controlPlane.extra = { binding: { ...answerFor(w.workspaceId).binding, endpoint: "https://r2.example.test", region: "auto" } };
  const object = w.ns.get(w.ns.idFromName(`workspace:${w.workspaceId}`));
  const inner = object.fetch;
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  let putsAsked = 0;
  object.fetch = async (request) => {
    if (new URL(request.url).pathname.includes("ws.binding.put")) {
      putsAsked += 1;
      await gate;
    }
    return inner(request);
  };
  const deferred = [];
  const opened = await Promise.race([
    storeForSession(w.session, w.env, w.controlPlane).then((store) => {
      store.backupBehind.defer = (work) => deferred.push(work);
      return store;
    }),
    new Promise((resolve) => setTimeout(() => resolve("held"), 1000)),
  ]);
  assert.notEqual(opened, "held", "the store waited for the binding to be kept");
  assert.equal(opened.bindingFrom.source, "control_plane");
  assert.equal(opened.bindingFrom.reason, "none_kept");
  assert.equal(w.calls.binding, 1);
  release();
  assert.equal(deferred.length, 1, "the keep is handed to the request's waitUntil");
  await Promise.all(deferred);
  assert.equal(putsAsked, 1);
  const second = await open(w);
  assert.equal(second.source, "object", "the answer was kept for the next request");
  assert.equal(w.calls.binding, 1);
});

/**
 * The Worker env rides on the store a session opens, out of sight (`sessionStore.js`): `tools/session.js` reads the
 * form-wake flag and the Lab gate off `store.env`, and before this the live store had none, so form wakes never ran
 * (run 47408645562). Non-enumerable, so nothing that spreads, lists or logs a store carries the env's secrets.
 * Sabotage: removing the attach from `openSessionStore` or `storeForOpenedBinding` fails this test.
 */
test("a session's store and an opened binding's store carry the Worker env, never enumerable or writable", { skip }, async () => {
  const { storeForSession, storeForOpenedBinding } = await import("../src/session.js");
  const w = await world();
  for (const name of ["noteIdLookup", "noteIdWrote", "noteIdAdopt", "noteIdRemoved"]) w.controlPlane[name] = async () => null;
  w.controlPlane.extra = { binding: { ...answerFor(w.workspaceId).binding, endpoint: "https://r2.example.test", region: "auto" } };
  const opened = await storeForSession(w.session, w.env, w.controlPlane);
  opened.backupBehind.defer = () => {};
  const bound = storeForOpenedBinding(answerFor(w.workspaceId, w.controlPlane.extra), w.workspaceId, w.env);
  for (const [label, store] of [["storeForSession", opened], ["storeForOpenedBinding", bound]]) {
    assert.equal(store.env, w.env, `${label}: the env it was opened with`);
    const own = Object.getOwnPropertyDescriptor(store, "env");
    assert.ok(own, `${label}: the env is the store's own property`);
    assert.equal(own.enumerable, false, `${label}: never enumerable`);
    assert.equal(own.writable, false, `${label}: never writable`);
    assert.ok(!Object.keys(store).includes("env"));
    assert.ok(!JSON.stringify({ ...store }).includes(SECRET), `${label}: a spread store carries no secret`);
  }
});

/**
 * A sheet handed over where no wake can run says so in a code (`workspaceStore/serve.js`), so a staging run that saved
 * a form's rows and saw no wake can tell "never handed over" from "this workspace is not on its object". The line
 * carries the outcome and nothing of the sheet: no path, no id, no row. Sabotage: removing the line fails this test.
 */
test("a sheet handed to an object that cannot watch it logs a code and nothing of the sheet", { skip }, async () => {
  const w = await world();
  const logs = [];
  const real = console.log;
  console.log = (line) => logs.push(String(line));
  try {
    const row = "r-00000001,@dan,2026-12-04T10:00Z,Zanzibar-unique-answer-7731\n";
    const call = { path: "forms/volunteers.csv", etag: "m1", text: `Id,By,At:date,name\n${row}`, own: false, workspaceKind: "personal" };
    // The object holds the notes but has no form watcher in this world.
    assert.equal((await w.client.form.saved(call)).served, false);
    // A workspace whose notes are not on its object yet, watcher or not.
    const object = w.ns.get(w.ns.idFromName(`workspace:${w.workspaceId}`));
    object.store.formRows = { saved: () => ({ served: true }), own: () => ({ served: true }) };
    await w.client.setHome("bucket");
    assert.equal((await w.client.form.saved(call)).served, false);
    // Tex's mark is not a sheet save and logs nothing.
    await w.client.form.own({ path: call.path, etag: "m1" });
  } finally {
    console.log = real;
  }
  const wakes = logs.filter((line) => line.includes("form_rows_wake")).map((line) => JSON.parse(line));
  assert.deepEqual(wakes.map((line) => line.outcome), ["not_watched", "not_home"]);
  for (const line of logs.filter((l) => l.includes("form_rows_wake"))) {
    assert.ok(!/volunteers|Zanzibar|r-0000|ws_one|m1/.test(line), "a code, never the sheet, its rows or the workspace");
  }
});

/**
 * SUPA-180: a kept copy past FRESH_MS is served and refreshed behind the response. With `BINDING_REFRESH_SPACING=on`
 * two such opens in a row ask the control plane once, and after a failed refresh not again within the backoff; off,
 * each asks, as before. Who may read is still the object's answer on both: both opens are served from it.
 * Sabotage: calling `later(refreshBehind(...))` without `mayRefresh` in `sessionStore.js` fails the "on" half.
 */
test("stale opens through the session store: the refresh is spaced per workspace when switched on", { skip }, async () => {
  const { storeForSession } = await import("../src/session.js");
  const { forgetRefreshes } = await import("../src/store/bindingRefresh.js");
  for (const spacing of ["off", "on"]) {
    forgetRefreshes();
    const w = await world();
    w.env.BINDING_REFRESH_SPACING = spacing;
    for (const name of ["noteIdLookup", "noteIdWrote", "noteIdAdopt", "noteIdRemoved"]) w.controlPlane[name] = async () => null;
    w.controlPlane.extra = { binding: { ...answerFor(w.workspaceId).binding, endpoint: "https://r2.example.test", region: "auto" } };
    // Kept once, then aged past FRESH_MS in the object's own row.
    await open(w);
    const object = w.ns.get(w.ns.idFromName(`workspace:${w.workspaceId}`));
    const age = () => {
      const row = object.store.binding.get();
      object.store.binding.put({ sealed: row.sealed, at: Date.now() - FRESH_MS - 1000, epoch: row.epoch });
    };
    const asked = w.calls.binding;
    let failing = spacing === "on";
    const answer = w.controlPlane.getStorageBinding;
    w.controlPlane.getStorageBinding = async (...args) => {
      if (failing) {
        w.calls.binding += 1;
        throw new Error("timed out");
      }
      return answer(...args);
    };
    const openStale = async () => {
      age();
      const deferred = [];
      const store = await storeForSession(w.session, w.env, w.controlPlane);
      store.backupBehind.defer = (work) => deferred.push(work);
      assert.equal(store.bindingFrom.source, "object");
      assert.equal(store.bindingFrom.reason, "stale_served");
      await Promise.all(deferred);
    };
    await openStale();
    await openStale();
    if (spacing === "off") {
      assert.equal(w.calls.binding - asked, 2, "off: every stale open asks the control plane");
    } else {
      assert.equal(w.calls.binding - asked, 1, "on: the second stale open does not ask again");
      // A refresh that would now succeed still waits: the slot is held (the backoff itself is in bindingRefresh.test.mjs).
      failing = false;
      await openStale();
      assert.equal(w.calls.binding - asked, 1);
    }
  }
  forgetRefreshes();
});
