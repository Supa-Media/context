// The gateway judges an object-home workspace's privacy from the object's own rules on a binding miss too (SUPA-93,
// `docs/decisions/storage-and-credentials/privacy-from-the-object.md`). Where the object answered this reader's rules
// and only a usable binding was missing (`store/objectBinding.js`), `/gateway/binding` is asked with
// `privacyFromObject`, and an answer of `privacyFrom: "object"` builds the store on the object's rules. Where
// the control plane still renders the rules (the flag off), the object's are used all the same, as on a hit. One that says `object` to a request that
// held none fails closed: no rules at all, never another reader's.
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { bindingRows } from "../src/workspaceStore/bindingRows.js";
import { workspaceMarks } from "../src/workspaceStore/marks.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { workspaceClient } from "../src/workspaceStore/api.js";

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

import { FRESH_MS, openedFromObject } from "../src/store/objectBinding.js";

const SECRET = "gateway-secret-for-tests-only-0123456789";
/** The object's rules for a member, and the control plane's (another etag), so the test can tell which one judged. */
const OBJECT_RULES = { etag: "object.4", accessVersion: 4, folders: [{ prefix: "", visibility: "team" }], notes: [] };
const CONVEX_RULES = { etag: "convex.4", accessVersion: 4, folders: [{ prefix: "", visibility: "team" }], notes: [] };
const MEMBER = { userId: "user_a", personalWorkspaceId: "ws_pa", role: "editor", groups: [], at: 1 };

function answerFor(workspaceId) {
  return {
    binding: {
      workspaceId,
      provider: "r2",
      bucket: `bucket-${workspaceId}`,
      accessKeyId: `key-${workspaceId}`,
      secretAccessKey: `secret-${workspaceId}`,
      endpoint: "https://r2.example.test",
      region: "auto",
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
    idLayout: "keys",
    keyed: true,
  };
}

/** A mark left open in the object: a change is coming, and has not landed once the object's wait is over (not really waited here). */
function changeComing(w, t) {
  w.ns.get(w.ns.idFromName(`workspace:${w.workspaceId}`)).store.marks.open("mark-behind-01");
  const real = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", (run, _ms, ...args) => real(run, 0, ...args));
}

/**
 * A workspace on its object with `user_a` a member and no binding kept yet. The control plane answers as
 * `/gateway/binding` does with the flag on (`mode: "object"`: no rules, `privacyFrom: "object"` when asked) or off
 * (`mode: "convex"`: its own rules always), and records each ask and the rules each store was built on.
 */
async function world({ mode }) {
  const workspaceId = "ws_one";
  const ns = namespace();
  const env = { WORKSPACE_STORE: ns, GATEWAY_SECRET: SECRET };
  const client = workspaceClient(env, workspaceId);
  await client.setHome("object");
  await client.setEncryption("none");
  await client.rules.put(OBJECT_RULES, "member");
  const object = ns.get(ns.idFromName(`workspace:${workspaceId}`));
  object.store.members.put("members", [MEMBER]);
  object.store.members.setHome("object");
  const asks = [];
  const built = [];
  const controlPlane = {
    mode,
    getStorageBinding: async (_token, _workspace, _rotation, options) => {
      // What the gateway asked beyond the token: `null` for a plain ask.
      asks.push(options ?? null);
      options ??= {};
      const answer = answerFor(workspaceId);
      if (controlPlane.mode === "lie") return { ...answer, privacyFrom: "object" };
      if (controlPlane.mode === "object" && options.privacyFromObject === true) return { ...answer, privacyFrom: "object" };
      return { ...answer, privacy: CONVEX_RULES };
    },
    privacyAuthority: (_proof, _workspace, rules) => {
      built.push(rules);
      return { rules };
    },
  };
  for (const name of ["noteIdLookup", "noteIdWrote", "noteIdAdopt", "noteIdRemoved"]) controlPlane[name] = async () => null;
  const session = { workspaceId, actorUserId: "user_a", scope: "team", grantedGroups: [], accessToken: "token" };
  return { ns, env, client, object, controlPlane, asks, built, session, workspaceId };
}

async function openStore(w, session = w.session) {
  const { storeForSession } = await import("../src/session.js");
  const deferred = [];
  const store = await storeForSession(session, w.env, w.controlPlane);
  store.backupBehind.defer = (work) => deferred.push(work);
  await Promise.all(deferred);
  return store;
}

/**
 * Sabotage: dropping `rules` from `objectBinding.js`'s misses, or the `privacyFrom` swap in `sessionStore.js`, fails
 * this test (the ask is not sent, or the store is built on no rules).
 */
test("a binding miss asks the control plane not to render the rules, and the store judges by the object's", { skip }, async () => {
  const w = await world({ mode: "object" });
  const store = await openStore(w);
  assert.equal(store.bindingFrom.source, "control_plane");
  assert.equal(store.bindingFrom.reason, "none_kept");
  assert.deepEqual(w.asks, [{ privacyFromObject: true }]);
  assert.deepEqual(w.built, [OBJECT_RULES], "the store is built on the object's rules for this reader");
  // The answer was kept without any rules, and the next request is served from the object, as before.
  const next = await openStore(w);
  assert.equal(next.bindingFrom.source, "object");
  assert.equal(w.asks.length, 1);
  assert.deepEqual(w.built[1], OBJECT_RULES);
});

test("with the flag off the store still judges by the object's rules, as where the binding is kept there", { skip }, async () => {
  const w = await world({ mode: "convex" });
  await openStore(w);
  assert.deepEqual(w.asks, [{ privacyFromObject: true }]);
  assert.deepEqual(w.built, [OBJECT_RULES]);
});

test("a reader the object answers no rules for is judged by the control plane's", { skip }, async () => {
  const w = await world({ mode: "convex" });
  await openStore(w, { ...w.session, actorUserId: "user_b" });
  assert.deepEqual(w.asks, [null]);
  assert.deepEqual(w.built, [CONVEX_RULES]);
});

test("ATTACK: a reader the object holds no rules for is never told the object judges, and fails closed on a lying answer", { skip }, async () => {
  const w = await world({ mode: "lie" });
  // A member the object does not know: the object answers no rules for them, so the control plane decides.
  const stranger = { ...w.session, actorUserId: "user_b" };
  const first = await openedFromObject(stranger, w.env);
  assert.equal(first.reason, "not_a_member");
  assert.equal(first.rules, undefined, "a miss before the reader's rules carries none");
  // The control plane answered `privacyFrom: "object"` anyway: refused, retryable, never a store built on null rules
  // (which `withPrivacyAuthority` would read as `held.notes`) and never the member's.
  await assert.rejects(openStore(w, stranger), (error) => error?.name === "StorageUnavailable" && /object rules not held/.test(error.message));
  assert.deepEqual(w.asks, [null], "no privacyFromObject ask without the object's rules in hand");
  assert.deepEqual(w.built, []);
});

test("ATTACK: a stopped copy with no object rules held is refused, never built on null rules", { skip }, async (t) => {
  // The copy has stopped and the object holds no rules for this reader (behind): the control plane answers without
  // privacy, and the store refuses rather than reading `held.notes` from null.
  const w = await world({ mode: "object" });
  w.controlPlane.getStorageBinding = async (_token, _workspace, _rotation, options) => {
    w.asks.push(options ?? null);
    return answerFor(w.workspaceId);
  };
  changeComing(w, t);
  await assert.rejects(openStore(w), (error) => error?.name === "StorageUnavailable" && /privacy rules not held/.test(error.message));
  assert.deepEqual(w.built, [], "no store is built on missing rules");
});

test("ATTACK: a change still coming (behind) carries no rules, and the control plane renders them", { skip }, async (t) => {
  const w = await world({ mode: "object" });
  changeComing(w, t);
  const first = await openedFromObject(w.session, w.env);
  assert.equal(first.reason, "behind");
  assert.equal(first.rules, undefined);
  await openStore(w);
  assert.deepEqual(w.asks, [null], "asked as before");
  assert.deepEqual(w.built, [CONVEX_RULES]);
});

test("a refresh behind a stale-served open asks for the binding alone", { skip }, async () => {
  const w = await world({ mode: "object" });
  await openStore(w);
  const row = w.object.store.binding.get();
  w.object.store.binding.put({ sealed: row.sealed, at: Date.now() - FRESH_MS - 1000, epoch: row.epoch });
  const store = await openStore(w);
  assert.equal(store.bindingFrom.reason, "stale_served");
  assert.deepEqual(w.asks, [{ privacyFromObject: true }, { privacyFromObject: true }]);
  assert.deepEqual(w.built, [OBJECT_RULES, OBJECT_RULES]);
});

test("Tex's setup read still says it is one, beside the rules it holds", () => {
  // The ask's shape, read off the request body the control-plane client sends (`controlPlane/session.js`).
  return import("../src/controlPlane/index.js").then(async ({ createControlPlane }) => {
    const bodies = [];
    const fetchImpl = async (_url, init) => {
      const body = JSON.parse(init.body);
      bodies.push(body);
      // `privacyFrom` beside rules, or rules alone: either way an answer with rules is read as the rules.
      const answer = body.privacyFromObject === true ? { ...answerFor("ws_one"), privacyFrom: "object" } : { ...answerFor("ws_one"), privacy: CONVEX_RULES, privacyFrom: "object" };
      return new Response(JSON.stringify(answer), { status: 200, headers: { "content-type": "application/json" } });
    };
    const cp = createControlPlane({ CONTROL_PLANE_URL: "https://control.example.test", GATEWAY_SECRET: SECRET }, { fetchImpl });
    const answer = await cp.getStorageBinding("token", "ws_one", undefined, { setupRead: true, privacyFromObject: true });
    assert.equal(bodies[0].setupRead, true);
    assert.equal(bodies[0].privacyFromObject, true);
    assert.equal(answer.privacyFrom, "object");
    assert.equal(answer.privacy, null);
    // An answer carrying rules is never read as the object's.
    bodies.length = 0;
    const plain = await cp.getStorageBinding("token", "ws_one");
    assert.equal(bodies[0].privacyFromObject, undefined);
    assert.equal(plain.privacyFrom, undefined);
    assert.deepEqual(plain.privacy, CONVEX_RULES);
  });
});

// Linus's review of #1345 (SUPA-93): every miss that carries the object's rules (none_kept, stale, seal_refused,
// kept_not_usable) builds the store on them for a member, a guest, a Tex guest chat and Tex's setup read; and with the
// copy stopped, a reader the object holds no rules for is refused, retryable, never a store built on null rules.
// Sabotage: drop `rules: held.rules` from any miss in `objectBinding.js` and that reason's row fails; drop the null
// check in `withPrivacyAuthority` and the last test fails.
import { sealBinding } from "../src/workspaceStore/bindingSeal.js";
import { READS_AS_CHAT, READS_AS_GUEST } from "../src/privacy/engine.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { createPrivacyMethods } from "../src/controlPlane/privacy.js";

const GUEST_RULES = { etag: "g.1", accessVersion: 1, folders: [{ prefix: "", visibility: "private" }, { prefix: "open", visibility: "team" }, { prefix: "crew", visibility: "@#crew-home" }], notes: [] };

const AUDIENCES = {
  member: (s) => s,
  guest: (s) => ({ ...s, grantedGroups: [READS_AS_GUEST] }),
  "Tex chat": (s) => ({ ...s, grantedGroups: [READS_AS_CHAT, "#crew-home"], chatNames: ["#crew-home"] }),
  "Tex setup": (s) => ({ ...s, workspaceSlug: "context-lc", actorClientId: "context_texts", role: "member", scope: "team", grantedGroups: [], setupRead: true }),
};

/** Puts the object's kept binding in the state each miss reason names; none_kept keeps nothing. */
const MISSES = {
  none_kept: async () => {},
  stale: async (w, epoch) => {
    const sealed = await sealBinding(answerFor(w.workspaceId), { secret: SECRET, workspaceId: w.workspaceId });
    w.object.store.binding.put({ sealed, at: Date.now() + 10 * 60 * 1000, epoch });
  },
  seal_refused: async (w, epoch) => {
    const sealed = await sealBinding(answerFor(w.workspaceId), { secret: "another-secret-entirely-0123456789", workspaceId: w.workspaceId });
    w.object.store.binding.put({ sealed, at: Date.now(), epoch });
  },
  kept_not_usable: async (w, epoch) => {
    const sealed = await sealBinding(answerFor("ws_two"), { secret: SECRET, workspaceId: w.workspaceId });
    w.object.store.binding.put({ sealed, at: Date.now(), epoch });
  },
};

/** A world whose object holds guest rules too, with the given miss in place (an epoch from one kept member open). */
async function missWorld(reason, mode = "object") {
  const w = await world({ mode });
  await w.client.rules.put(GUEST_RULES, "guest");
  if (reason !== "none_kept") {
    await openStore(w);
    const { epoch } = w.object.store.binding.get();
    await MISSES[reason](w, epoch);
    w.asks.length = 0;
    w.built.length = 0;
  }
  return w;
}

for (const reason of Object.keys(MISSES)) {
  for (const [audience, as] of Object.entries(AUDIENCES)) {
    test(`a ${reason} miss for a ${audience} builds the store on the object's rules for that reader`, { skip }, async () => {
      const w = await missWorld(reason);
      const session = as(w.session);
      const first = await openedFromObject(session, w.env);
      assert.equal(first.reason, reason);
      assert.ok(first.rules && typeof first.rules === "object", "the miss carries the object's rules");
      const store = await openStore(w, session);
      assert.equal(store.bindingFrom.reason, reason);
      assert.equal(w.asks.length, 1);
      assert.equal(w.asks[0].privacyFromObject, true);
      assert.deepEqual(w.built, [first.rules], "judged by the object's rules for this reader, never the control plane's");
      assert.notDeepEqual(w.built[0], CONVEX_RULES);
    });
  }
}

test("ATTACK: with the copy stopped, a reader the object holds no rules for is refused for every audience", { skip }, async (t) => {
  // The control plane renders nothing once the copy has stopped: no privacy, and `privacyFrom` only when asked.
  const cases = [
    ["member, not a member", (s) => ({ ...s, actorUserId: "user_b" }), "not_a_member", false],
    ["guest, no guest rules", AUDIENCES.guest, "reader_refused", true],
    ["Tex chat, no guest rules", AUDIENCES["Tex chat"], "reader_refused", true],
    ["member, behind", AUDIENCES.member, "behind", false],
    ["guest, behind", AUDIENCES.guest, "behind", false],
    ["Tex chat, behind", AUDIENCES["Tex chat"], "behind", false],
    ["Tex setup, behind", AUDIENCES["Tex setup"], "behind", false],
  ];
  for (const [label, as, reason, noGuestRules] of cases) {
    const w = await world({ mode: "object" });
    if (!noGuestRules) await w.client.rules.put(GUEST_RULES, "guest");
    w.controlPlane.getStorageBinding = async (_token, _workspace, _rotation, options) => {
      w.asks.push(options ?? null);
      return options?.privacyFromObject === true ? { ...answerFor(w.workspaceId), privacyFrom: "object" } : answerFor(w.workspaceId);
    };
    if (reason === "behind") {
      changeComing(w, t);
    }
    const session = as(w.session);
    const first = await openedFromObject(session, w.env);
    assert.equal(first.reason, reason, label);
    assert.equal(first.rules, undefined, label);
    await assert.rejects(openStore(w, session), (error) => error?.name === "StorageUnavailable", label);
    assert.deepEqual(w.built, [], `${label}: no store is built on missing rules`);
  }
});

test("ATTACK: a note read through the real withPrivacyAuthority with no rules is refused, never a TypeError", async () => {
  const reads = [];
  const store = { get: async (key) => (reads.push(key), { body: "secret", etag: "e1" }), head: async () => ({ etag: "e1" }) };
  const authority = createPrivacyMethods({ post: async () => ({ ok: true }) }).privacyAuthority({ accessToken: "token" }, "ws_one", null);
  assert.equal(authority.rules, null);
  let wrapped = null;
  await assert.rejects(
    (async () => {
      wrapped = withPrivacyAuthority(store, authority);
      await wrapped.get("notes/plan.md");
      await wrapped.get(".context/privacy.md");
    })(),
    (error) => error?.name === "StorageUnavailable" && /privacy rules not held/.test(error.message),
  );
  assert.equal(wrapped, null, "no store is handed out");
  assert.deepEqual(reads, [], "no note was read");
});
