// A workspace's share links, owned by its own object (src/workspaceStore/shareLinks.js, shareLinkOpens.js) and found by
// their tokens (shareTokens.js). Proves the six the plan names (projects/off-convex/share-tokens-out.md):
//   1. a revoke is one delete, and every link to the share dies at once;
//   2. a token from workspace A never opens workspace B;
//   3. a tampered workspace id looks like a missing share;
//   4. a named share still needs the addressed person (and a re-claimed handle is not them);
//   5. a folder link still narrows through the live rows (private subfolder, held-back note, group note);
//   6. an old link keeps working after the carry, through the gateway's hash index.
// And who may change one, what a card may say, and that the control plane's links come once and never come back.
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { SHARE_LINK_OPS, workspaceShareLinks } from "../src/workspaceStore/shareLinks.js";
import { SHARE_OPEN_OPS } from "../src/workspaceStore/shareLinkOpens.js";
import { resolveShareToken, shareLinkToken, shareTokenHash } from "../src/workspaceStore/shareTokens.js";
import { handleWorkspaceStoreDoor } from "../src/workspaceStore/door.js";
import { shareIndexClient } from "../src/workspaceStore/shareIndex.js";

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

// Fake identifiers and tokens only.
const NOTE = (n) => `0199b000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const LEGACY = (n) => String(n).repeat(64).slice(0, 64).replace(/[^0-9a-f]/g, "a");
const SECRET = (c) => c.repeat(43);
const RULES = {
  accessVersion: 1,
  folders: [
    { prefix: "plans", visibility: "team" },
    { prefix: "plans/secret", visibility: "private" },
    { prefix: "plans/design", visibility: "@#design" },
  ],
  notes: [{ path: "plans/held.md", visibility: "private" }],
};

/** One world: named objects, each a workspace object or an index object, served as the Durable Object serves them. */
function world() {
  const objects = new Map();
  const open = (name) => {
    if (!objects.has(name)) {
      const sql = durableSql();
      const store = { sql, objects: texObjects(sql), rows: workspaceRows(sql), members: workspaceMembers(sql), shareLinks: workspaceShareLinks(sql), hosting: { place: null, refuses: () => false, get() { return this.place === null ? null : { place: this.place }; } } };
      // The object's own index writer, as `workspaceStore.js` wires it: the real client over the binding below.
      store.indexShare = async (hash, workspaceId) => await shareIndexClient(env, hash)?.set(workspaceId);
      objects.set(name, store);
    }
    return objects.get(name);
  };
  // The `WORKSPACE_STORE` binding's stand-in: each name opens its object, served as the Durable Object serves it.
  const env = {
    WORKSPACE_STORE: {
      idFromName: (name) => name,
      get: (name) => ({ fetch: async (request) => await serveWorkspaceStore(open(name), request) }),
    },
  };
  const call = async (name, op, fields = {}) => {
    const response = await serveWorkspaceStore(open(name), new Request("https://ws/call", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify(fields) }));
    return await response.json();
  };
  const workspace = (id) => {
    const store = open(`workspace:${id}`);
    store.rows.pinWorkspace(id);
    return {
      store,
      ask: async (op, fields = {}) => await call(`workspace:${id}`, op, { ...fields, workspaceId: id }),
    };
  };
  // The gateway's two clients, as `api.js` and `shareIndex.js` give them, over the same objects.
  const clients = {
    objects: (id) => ({ open: async (fields) => await call(`workspace:${id}`, "ws.sharelinks.open", { ...fields, workspaceId: id }) }),
    index: (hash) => shareIndexClient(env, hash),
  };
  return { workspace, clients, objects };
}

/** A workspace on its object, with the tree and rules the tests read. */
function seeded(w, id) {
  const ws = w.workspace(id);
  ws.store.rows.setHome("object");
  ws.store.rows.putRules(RULES);
  ws.store.members.put("members", [
    { userId: "u-owner", personalWorkspaceId: "p-u-owner", role: "owner", groups: [], at: 1 },
    { userId: "u-two", personalWorkspaceId: "p-u-two", role: "owner", groups: [], at: 1 },
    { userId: "u-editor", personalWorkspaceId: "p-u-editor", role: "editor", groups: [], at: 1 },
    { userId: "u-member", personalWorkspaceId: "p-u-member", role: "member", groups: [], at: 1 },
  ]);
  ws.store.rows.put([
    { id: `${id}-r1`, noteId: NOTE(1), path: "plans/q1.md", kind: "file", at: 10 },
    { id: `${id}-r2`, noteId: NOTE(2), path: "plans", kind: "folder", at: 10 },
    { id: `${id}-r3`, noteId: NOTE(3), path: "plans/secret", kind: "folder", at: 10 },
    { id: `${id}-r4`, noteId: NOTE(4), path: "plans/secret/salary.md", kind: "file", at: 10 },
    { id: `${id}-r5`, noteId: NOTE(5), path: "plans/held.md", kind: "file", at: 10 },
    { id: `${id}-r6`, noteId: NOTE(6), path: "plans/design/logo.md", kind: "file", at: 10 },
    { id: `${id}-r7`, noteId: NOTE(7), path: "plans/q2.md", kind: "file", at: 10 },
  ]);
  return ws;
}

const KEY = "k".repeat(40);

/** A carried link, with its new token's hash, as the gateway makes one from the control plane's row. */
async function row(workspaceId, shareId, fields = {}) {
  const { legacy, ...rest } = fields;
  return {
    shareId,
    tokenHash: await shareTokenHash(await shareLinkToken(KEY, workspaceId, shareId)),
    legacyHash: legacy === undefined ? null : await shareTokenHash(legacy),
    entryId: NOTE(1),
    entryPath: "plans/q1.md",
    entryKind: "note",
    audience: "anyone",
    recipient: "",
    sharedBy: "u-owner",
    createdAt: 5,
    title: "Q1",
    showTitle: true,
    ...rest,
  };
}

const carry = async (ws, ...rows) => await ws.ask("ws.sharelinks.carry", { rows });
const opened = async (w, token, extra = {}) => (await resolveShareToken(token, { ...w.clients, ...extra }))?.answer ?? null;
const NOTHING = { served: true, view: null };

test("1: a revoke is one delete, and both of a share's links die at once", { skip }, async () => {
  const w = world();
  const ws = seeded(w, "wsA");
  const token = await shareLinkToken(KEY, "wsA", "s1");
  const old = LEGACY(4);
  await carry(ws, await row("wsA", "s1", { legacy: old }));
  assert.equal((await opened(w, token)).view.path, "plans/q1.md");
  assert.equal((await opened(w, old)).view.shareId, "s1");
  assert.equal((await ws.ask("ws.sharelinks.change", { by: "u-owner", kind: "end", shareId: "s1" })).ok, true);
  assert.deepEqual(await opened(w, token), NOTHING);
  assert.deepEqual(await opened(w, old), NOTHING);
  assert.equal(ws.store.shareLinks.list().length, 0);
  // The control plane's copy never brings it back.
  assert.deepEqual(await carry(ws, await row("wsA", "s1", { legacy: old })), { carried: true, kept: false });
  assert.deepEqual(await opened(w, old), NOTHING);
});

test("a link made with a new key opens the same share, the one sent before too, and a revoke ends every one", { skip }, async () => {
  const w = world();
  const ws = seeded(w, "wsA");
  const old = LEGACY(5);
  await carry(ws, await row("wsA", "s1", { legacy: old }), await row("wsA", "s2", { entryId: NOTE(7) }));
  const before = await shareLinkToken(KEY, "wsA", "s1");
  const after = await shareLinkToken("n".repeat(40), "wsA", "s1");
  assert.deepEqual(await opened(w, after), NOTHING);
  const change = async (by, shareId) => await ws.ask("ws.sharelinks.change", { by, kind: "token", shareId, tokenHash: await shareTokenHash(after) });
  assert.equal((await change("u-editor", "s1")).ok, false);
  assert.equal((await change("u-owner", "s1")).ok, true);
  assert.ok((await change("u-owner", "s2")).error, "one share's token is never another's");
  for (const token of [before, after, old]) assert.equal((await opened(w, token)).view.shareId, "s1");
  await ws.ask("ws.sharelinks.change", { by: "u-owner", kind: "end", shareId: "s1" });
  for (const token of [before, after, old]) assert.deepEqual(await opened(w, token), NOTHING);
});

test("2: a token from workspace A never opens workspace B", { skip }, async () => {
  const w = world();
  const a = seeded(w, "wsA");
  const b = seeded(w, "wsB");
  await carry(a, await row("wsA", "s1"));
  await carry(b);
  const token = await shareLinkToken(KEY, "wsA", "s1");
  assert.deepEqual(await b.ask("ws.sharelinks.open", { tokenHash: await shareTokenHash(token) }), NOTHING);
  assert.deepEqual(await opened(w, token.replace("cst1.wsA.", "cst1.wsB.")), NOTHING);
  assert.notEqual(await shareLinkToken(KEY, "wsB", "s1"), token.replace("cst1.wsA.", "cst1.wsB."), "the secret is this workspace's alone");
  // B claiming an old link of A's keeps nothing, and the index stays A's.
  const old = LEGACY(3);
  const c = seeded(w, "wsC");
  const d = seeded(w, "wsD");
  await carry(c, await row("wsC", "s1", { legacy: old }));
  await assert.rejects(carry(d, await row("wsD", "s1", { legacy: old })), /another workspace/);
  assert.equal(d.store.shareLinks.carried(), false);
  assert.equal((await resolveShareToken(old, w.clients)).workspaceId, "wsC");
});

test("3: a tampered workspace id looks like a missing share", { skip }, async () => {
  const w = world();
  await carry(seeded(w, "wsA"), await row("wsA", "s1"));
  await carry(seeded(w, "wsZ"));
  const token = await shareLinkToken(KEY, "wsA", "s1");
  assert.deepEqual(await opened(w, await shareLinkToken(KEY, "wsA", "s2")), NOTHING);
  assert.deepEqual(await opened(w, token.replace("cst1.wsA.", "cst1.wsZ.")), NOTHING);
  for (const bad of [`${token}x`, token.slice(1), "cst1..x", "", LEGACY(1).toUpperCase(), null]) assert.equal(await resolveShareToken(bad, w.clients), null);
});

test("4: a named share still needs the addressed person", { skip }, async () => {
  const w = world();
  const a = seeded(w, "wsA");
  await carry(
    a,
    await row("wsA", "s1", { audience: "name", recipient: "Lk", recipientHeldSince: 40, entryId: NOTE(5) }),
    await row("wsA", "s2", { audience: "email", recipient: "lk@example.com" }),
    await row("wsA", "s3", { audience: "members" }),
    await row("wsA", "s4", { expiresAt: 1 }),
  );
  const [byName, byEmail, toMembers, expired] = await Promise.all(["s1", "s2", "s3", "s4"].map((id) => shareLinkToken(KEY, "wsA", id)));
  const lk = { userId: "u-lk", handles: [{ name: "lk", heldSince: 40 }], emails: ["LK@example.com"] };
  const stranger = { userId: "u-x", handles: [{ name: "x", heldSince: 1 }], emails: ["x@example.com"] };
  const reclaimed = { userId: "u-new", handles: [{ name: "lk", heldSince: 90 }], emails: [] };
  const { view } = await opened(w, byName, { reader: lk });
  assert.deepEqual([view.path, view.scope], ["plans/held.md", "private"], "naming somebody is the yes, for the note itself");
  for (const reader of [null, stranger, reclaimed, { ...lk, blocked: ["u-owner"] }]) assert.deepEqual(await opened(w, byName, { reader }), NOTHING);
  assert.equal((await opened(w, byEmail, { reader: lk })).view.path, "plans/q1.md");
  assert.deepEqual(await opened(w, byEmail, { reader: stranger }), NOTHING);
  assert.deepEqual(await opened(w, expired), NOTHING);
  assert.deepEqual(await opened(w, toMembers, { reader: lk }), NOTHING);
  assert.equal((await opened(w, toMembers, { reader: { userId: "u-member" } })).view.mayEdit, false);
  assert.equal((await opened(w, toMembers, { reader: { userId: "u-editor" } })).view.mayEdit, true);
});

test("5: a folder link still narrows through the live rows", { skip }, async () => {
  const w = world();
  const a = seeded(w, "wsA");
  await carry(a, await row("wsA", "f", { entryId: NOTE(2), entryPath: "plans", entryKind: "folder" }), await row("wsA", "n", { entryId: NOTE(7) }), await row("wsA", "h", { entryId: NOTE(5) }));
  const folder = await shareLinkToken(KEY, "wsA", "f");
  const at = async (path) => (await opened(w, folder, { path }))?.view ?? null;
  assert.equal((await at("plans")).kind, "folder");
  assert.equal((await at("plans/q1.md")).path, "plans/q1.md");
  for (const path of ["plans/secret/salary.md", "plans/secret", "plans/held.md", "plans/design/logo.md", "other/q1.md", "plansX/q1.md", "plans/gone.md"]) assert.equal(await at(path), null, path);
  a.store.rows.putRules({ ...RULES, accessVersion: 2, notes: [...RULES.notes, { path: "plans/q1.md", visibility: "private" }] });
  assert.equal(await at("plans/q1.md"), null, "the live rows decide");
  const note = await shareLinkToken(KEY, "wsA", "n");
  assert.equal((await opened(w, note)).view.path, "plans/q2.md");
  assert.deepEqual(await opened(w, note, { path: "plans/q1.md" }), NOTHING);
  assert.deepEqual(await opened(w, await shareLinkToken(KEY, "wsA", "h")), NOTHING, "a public link never opens a note held back");
});

test("6: an old link keeps working after the carry, and follows its note", { skip }, async () => {
  const w = world();
  const a = seeded(w, "wsA");
  const old = LEGACY(7);
  assert.equal(await resolveShareToken(old, w.clients), null);
  assert.deepEqual(await carry(a, await row("wsA", "s1", { legacy: old })), { carried: true, kept: true, count: 1 });
  a.store.rows.put([{ id: "wsA-r1", noteId: NOTE(1), path: "plans/renamed.md", kind: "file", at: 20 }, { id: "wsA-r9", noteId: NOTE(9), path: "plans/q1.md", kind: "file", at: 21 }]);
  assert.equal((await opened(w, old)).view.path, "plans/renamed.md", "never the note now at its old place");
});

test("a link stands only while whoever made it is an owner, and while the notes are here", { skip }, async () => {
  const w = world();
  const a = seeded(w, "wsA");
  await carry(a, await row("wsA", "s1"), await row("wsA", "s2", { sharedBy: "u-editor" }));
  const token = await shareLinkToken(KEY, "wsA", "s1");
  assert.deepEqual(await opened(w, await shareLinkToken(KEY, "wsA", "s2")), NOTHING);
  a.store.hosting.place = "mac";
  assert.deepEqual(await opened(w, token), NOTHING);
  a.store.hosting.place = null;
  assert.equal((await opened(w, token)).view.path, "plans/q1.md");
  a.store.members.put("members", [{ userId: "u-owner", personalWorkspaceId: "p-u-owner", role: "member", groups: [], at: 9 }]);
  assert.deepEqual(await opened(w, token), NOTHING);
});

test("nothing is answered before the links are here", { skip }, async () => {
  const w = world();
  const a = w.workspace("wsA");
  const token = await shareLinkToken(KEY, "wsA", "s1");
  assert.deepEqual(await carry(a, await row("wsA", "s1")), { carried: false });
  const ready = seeded(w, "wsB");
  const hash = await shareTokenHash(token);
  assert.deepEqual(await ready.ask("ws.sharelinks.open", { tokenHash: hash }), { served: false });
  assert.deepEqual(await ready.ask("ws.sharelinks.list", { by: "u-owner" }), { carried: false });
  // One row that cannot be kept leaves none kept.
  assert.ok((await carry(ready, await row("wsB", "s1"), { ...(await row("wsB", "s2")), token: "x" })).error);
  assert.deepEqual(await ready.ask("ws.sharelinks.list", { by: "u-owner" }), { carried: false });
});

const make = async (ws, by, shareId, link) =>
  await ws.ask("ws.sharelinks.change", { by, kind: "make", link: { shareId, tokenHash: await shareTokenHash(await shareLinkToken(KEY, "wsA", shareId)), ...link } });

test("only an owner sees, makes or changes a link", { skip }, async () => {
  const w = world();
  const a = seeded(w, "wsA");
  await carry(a, await row("wsA", "s1"));
  for (const by of ["u-editor", "u-member", "u-stranger", "", undefined]) {
    assert.deepEqual(await a.ask("ws.sharelinks.list", { by }), { carried: true, ok: false, code: "not_found" });
    assert.equal((await make(a, by, "s2", { path: "plans/q2.md", audience: "anyone" })).ok, false);
    for (const change of [{ kind: "end" }, { kind: "name", slug: "q1" }, { kind: "collect", on: true }]) assert.equal((await a.ask("ws.sharelinks.change", { by, shareId: "s1", ...change })).ok, false);
  }
  const { links } = await a.ask("ws.sharelinks.list", { by: "u-two" });
  assert.deepEqual(links.map((link) => [link.shareId, link.path, link.collect]), [["s1", "plans/q1.md", null]]);
  assert.equal(JSON.stringify(links).includes("cst1."), false);
});

test("making a link twice is one share, and what is not said stays as it was", { skip }, async () => {
  const w = world();
  const a = seeded(w, "wsA");
  await carry(a);
  const first = await make(a, "u-owner", "s1", { path: "plans/q1.md", audience: "anyone", title: "Q1", collect: true, cap: 7, showTitle: false });
  assert.deepEqual([first.made, first.link.shareId, first.link.sharedBy], [true, "s1", "u-owner"]);
  a.store.rows.put([{ id: "wsA-r1", noteId: NOTE(1), path: "plans/moved.md", kind: "file", at: 20 }]);
  const again = await make(a, "u-two", "s2", { path: "plans/moved.md", audience: "anyone" });
  assert.deepEqual([again.made, again.link.shareId, again.link.collect, again.link.cap, again.link.showTitle, again.link.title], [false, "s1", true, 7, false, "Q1"]);
  assert.equal((await make(a, "u-owner", "s3", { path: "plans/moved.md", audience: "members" })).made, true, "the team's link is another");
  // Taken back and made again: a new link.
  await a.ask("ws.sharelinks.change", { by: "u-owner", kind: "end", shareId: "s1" });
  assert.equal((await make(a, "u-owner", "s4", { path: "plans/moved.md", audience: "anyone" })).link.shareId, "s4");
  assert.deepEqual(await opened(w, await shareLinkToken(KEY, "wsA", "s1")), NOTHING);
  for (const path of ["plans/none.md", ".context/privacy.md"]) assert.equal((await make(a, "u-owner", "s5", { path, audience: "anyone" })).code, "not_found");
  assert.equal((await make(a, "u-owner", "s5", { path: "plans", audience: "anyone", collect: true })).code, "collect_needs_a_note");
  assert.equal((await make(a, "u-owner", "s5", { path: "plans/q2.md", audience: "members", collect: true })).code, "collect_needs_a_link");
});

test("a workspace has so many links, and one more is refused", { skip }, async () => {
  const w = world();
  const a = seeded(w, "wsA");
  await carry(a, ...(await Promise.all(Array.from({ length: 100 }, (_, n) => row("wsA", `s${n}`, { entryId: `gone-${n}` })))));
  assert.equal((await make(a, "u-owner", "x", { path: "plans/q1.md", audience: "anyone" })).code, "too_many");
});

test("a short name is one link's, and is free again after it", { skip }, async () => {
  const w = world();
  const a = seeded(w, "wsA");
  await carry(a, await row("wsA", "s1"), await row("wsA", "s2", { entryId: NOTE(7) }), await row("wsA", "s3", { audience: "members", slug: "team" }));
  const name = async (shareId, slug) => await a.ask("ws.sharelinks.change", { by: "u-owner", kind: "name", shareId, slug });
  assert.equal((await name("s1", "intake")).ok, true);
  assert.equal((await name("s2", "intake")).code, "taken");
  assert.equal((await a.ask("ws.sharelinks.open", { slug: "intake" })).view.shareId, "s1");
  assert.deepEqual(await a.ask("ws.sharelinks.open", { slug: "nobody" }), NOTHING);
  assert.deepEqual(await a.ask("ws.sharelinks.open", { slug: "team" }), NOTHING, "a name is a place, never a pass");
  assert.equal((await name("s1", null)).was, "intake");
  assert.equal((await name("s2", "intake")).ok, true);
  await a.ask("ws.sharelinks.change", { by: "u-owner", kind: "end", shareId: "s2" });
  assert.deepEqual(await a.ask("ws.sharelinks.open", { slug: "intake" }), NOTHING);
});

test("a card says the title its owner chose, and only for a link that stands", { skip }, async () => {
  const w = world();
  const a = seeded(w, "wsA");
  a.store.rows.put([{ id: "wsA-r8", noteId: NOTE(8), path: "plans/Big Plan.page.md", kind: "file", at: 10 }]);
  await carry(
    a,
    await row("wsA", "s1", { slug: "q1" }),
    await row("wsA", "s2", { audience: "name", recipient: "lk", slug: "lk", title: "For Lk" }),
    await row("wsA", "s3", { audience: "members", entryId: NOTE(8), title: "Big plan", cover: "old.png" }),
    await row("wsA", "s4", { audience: "members", entryId: NOTE(2), entryKind: "folder", entryPath: "plans", title: "Plans", children: ["q1.md"] }),
    await row("wsA", "s5", { entryId: NOTE(7), showTitle: false, slug: "hidden" }),
    await row("wsA", "s6", { entryId: NOTE(5), audience: "members", sharedBy: "u-editor", title: "Held" }),
  );
  const card = async (fields) => (await a.ask("ws.sharelinks.card", fields)).card;
  assert.deepEqual(await card({ slug: "q1" }), { title: "Q1", audience: "anyone", kind: "note", children: [], cover: null, noteId: NOTE(1) });
  assert.equal(await card({ slug: "lk" }), null, "a name anyone can guess says nothing of a person's link");
  assert.equal((await card({ tokenHash: await shareTokenHash(await shareLinkToken(KEY, "wsA", "s2")) })).title, "For Lk");
  await a.ask("ws.sharelinks.cover", { noteId: NOTE(8), leaf: "new.png" });
  assert.equal((await card({ path: "plans/Big Plan.page.md" })).cover, "new.png");
  assert.equal((await card({ path: "plans/big-plan.page.md" }))?.title, "Big plan", "its clean address finds it");
  assert.deepEqual([(await card({ path: "plans" })).kind, (await card({ path: "plans" })).children], ["folder", ["q1.md"]]);
  for (const path of ["plans/q1.md", "plans/held.md", "plans/none.md"]) assert.equal(await card({ path }), null, `${path}: nobody linked it for the team`);
  assert.equal(await card({ slug: "hidden" }), null);
});

test("a form's link takes answers to its cap, and says once when it nears it", { skip }, async () => {
  const w = world();
  const a = seeded(w, "wsA");
  await carry(a, await row("wsA", "s1", { slug: "form", collect: true, cap: 5, collected: 2 }), await row("wsA", "s2", { entryId: NOTE(7), slug: "read" }));
  const take = async (slug = "form") => await a.ask("ws.sharelinks.take", { slug });
  assert.equal((await take()).near, null);
  assert.deepEqual((await take()).near, { shareId: "s1", sharedBy: "u-owner", collected: 4, cap: 5 });
  assert.deepEqual(await take(), { served: true, taken: true, near: null });
  assert.deepEqual(await take(), { served: true, taken: false });
  assert.deepEqual(await take("read"), { served: true, taken: null });
  await a.ask("ws.sharelinks.change", { by: "u-owner", kind: "collect", shareId: "s1", on: false });
  assert.deepEqual(await take(), { served: true, taken: null });
  await a.ask("ws.sharelinks.change", { by: "u-owner", kind: "collect", shareId: "s1", on: true });
  assert.deepEqual(await take(), { served: true, taken: false }, "switched back on, it is as full as it was");
});

test("the control plane's door reaches no share link", async () => {
  for (const op of ["share.index.set", "share.index.get", ...Object.values(SHARE_LINK_OPS), ...Object.values(SHARE_OPEN_OPS)]) {
    const request = new Request("https://gw/internal/workspace-store", {
      method: "POST",
      headers: { Authorization: "Bearer s3cret-for-test", "x-workspace-ticket": "t", "x-tex-call": encodeURIComponent(JSON.stringify({ op })) },
      body: "{}",
    });
    const response = await handleWorkspaceStoreDoor(request, { GATEWAY_SECRET: "s3cret-for-test" }, { controlPlane: { openTexStoreTicket: async () => ({ workspaceId: "wsA", owners: [] }) } });
    assert.equal(response.status, 403, `${op} is refused`);
  }
});
