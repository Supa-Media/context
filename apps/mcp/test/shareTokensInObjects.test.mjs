// A workspace's share links, owned by its own object (src/workspaceStore/shareLinks.js, shareLinkOpens.js) and found by
// their tokens (shareTokens.js). Proves:
//   1. a revoke is one delete, and every link to the share dies at once;
//   2. a token from workspace A never opens workspace B;
//   3. a tampered workspace id looks like a missing share;
//   4. a link for the team hands out no text, only the way to a note, and one made for a person opens for them alone;
//   5. a folder link still narrows through the live rows (private subfolder, held-back note, group note);
//   6. an old link keeps working after the carry (shareCarry.js), through the gateway's hash index.
// And who may change one, what a card may say, and that the control plane's links come once and never come back.
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { SHARE_LINK_OPS, workspaceShareLinks } from "../src/workspaceStore/shareLinks.js";
import { SHARE_OPEN_OPS, linkedOutsideHere } from "../src/workspaceStore/shareLinkOpens.js";
import { shareLinkToken, shareTokenHash, shareTokenHome } from "../src/workspaceStore/shareTokens.js";
import { renderEncryptedNote } from "../src/encryption/format.js";
import { SEALED } from "../src/privacy/engine.js";
import comments from "../../../packages/shared/src/comments.cjs";
import { durableSqlite } from "./durableSqlite.mjs";
import { handleWorkspaceStoreDoor } from "../src/workspaceStore/door.js";
import { shareIndexClient } from "../src/workspaceStore/shareIndex.js";

const KEY = "k".repeat(40);
// Fake identifiers and tokens only.
const NOTE = (n) => `0199b000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const LEGACY = (n) => String(n).repeat(64).slice(0, 64).replace(/[^0-9a-f]/g, "a");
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
      const { sql, transact } = durableSqlite();
      const store = { sql, objects: texObjects(sql), rows: workspaceRows(sql), members: workspaceMembers(sql), shareLinks: workspaceShareLinks(sql), transact, shareKey: KEY, log() {}, hosting: { place: null, refuses: () => false, closed() { return this.place !== null; }, get() { return this.place === null ? null : { place: this.place }; } } };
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
  /** What a presented token opens, as the gateway asks: found by its home, then opened by its hash. Null for a token nobody holds. */
  const opened = async (token, more = {}) => {
    const home = await shareTokenHome(token, (hash) => shareIndexClient(env, hash));
    return home === null ? null : await call(`workspace:${home.workspaceId}`, "ws.sharelinks.open", { ...more, tokenHash: home.tokenHash, workspaceId: home.workspaceId });
  };
  return { workspace, opened, objects };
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
  for (const n of [1, 4, 5, 6, 7]) ws.store.objects.put(`notes/${NOTE(n)}.md`, new TextEncoder().encode(`# Q${n}\n`), {});
  return ws;
}

/** An old link's token: the control plane's, 64 hex characters, worked out here from a word so a test can name it. */
const old = async (word) => await shareTokenHash(`old ${word}`);

/** A link as the control plane hands it over: by its token's hash, never the token. */
const row = async (word, fields = {}) => ({
  legacyHash: await shareTokenHash(await old(word)),
  entryId: NOTE(1),
  entryPath: "plans/q1.md",
  entryKind: "note",
  audience: "anyone",
  sharedBy: "u-owner",
  createdAt: 5,
  title: word,
  showTitle: true,
  ...fields,
});

/** The workspace's links brought over, `links` being all the control plane holds. Its owner's list after. */
async function carry(ws, ...links) {
  ws.store.takeShareLinks ??= async () => links;
  return (await ws.ask("ws.sharelinks.list", { by: "u-owner" })).links;
}
const NOTHING = { served: true, view: null };
const commented = (text) => comments.applyChanges(text, comments.addThread(text, { quote: "The plan.", author: "ann", body: "secret remark", at: "2027-01-02T00:00:00Z" }).changes);
const change = async (ws, kind, fields = {}, by = "u-owner") => await ws.ask("ws.sharelinks.change", { by, kind, ...fields });
const make = async (ws, link, by) => await change(ws, "make", { link }, by);
const named = (links, title) => links.find((link) => link.title === title);

test("1: a revoke is one delete, and both of a share's links die at once", async () => {
  const w = world();
  const ws = seeded(w, "wsA");
  const [link] = await carry(ws, await row("s1"));
  for (const token of [link.token, await old("s1")]) {
    const { view } = await w.opened(token);
    assert.deepEqual([view.opens, view.path, view.entryPath, view.text, view.kind], ["content", "q1.md", "q1.md", "# Q1\n", "note"]);
    assert.equal(view.collecting, false);
  }
  assert.equal((await change(ws, "end", { shareId: link.shareId })).ok, true);
  for (const token of [link.token, await old("s1")]) assert.deepEqual(await w.opened(token), NOTHING);
  // The control plane's copy never brings it back.
  assert.deepEqual(await carry(ws), []);
  assert.deepEqual(await w.opened(await old("s1")), NOTHING);
});

test("with a new key a copied link is new, the ones sent before keep opening, and a revoke ends every one", async () => {
  const w = world();
  const ws = seeded(w, "wsA");
  const [before] = await carry(ws, await row("s1"), await row("s2", { entryId: NOTE(7) }));
  ws.store.shareKey = "n".repeat(40);
  const after = named(await carry(ws), "s1");
  assert.notEqual(after.token, before.token);
  const tokens = [before.token, after.token, await old("s1")];
  for (const token of tokens) assert.equal((await w.opened(token)).view.path, "q1.md");
  await change(ws, "end", { shareId: before.shareId });
  for (const token of tokens) assert.deepEqual(await w.opened(token), NOTHING);
  const s2 = named(await carry(ws), "s2");
  assert.deepEqual([...new Set(ws.store.sql.exec("SELECT share_id FROM share_link_tokens").toArray().map((held) => held.share_id))], [s2.shareId], "and no hash of it stays");
});

test("2: a token from workspace A never opens workspace B", async () => {
  const w = world();
  const [{ token, shareId }] = await carry(seeded(w, "wsA"), await row("s1"));
  const b = seeded(w, "wsB");
  await carry(b);
  assert.deepEqual(await b.ask("ws.sharelinks.open", { tokenHash: await shareTokenHash(token) }), NOTHING);
  assert.deepEqual(await w.opened(token.replace("cst1.wsA.", "cst1.wsB.")), NOTHING);
  assert.notEqual(await shareLinkToken(KEY, "wsB", shareId), token.replace("cst1.wsA.", "cst1.wsB."), "the secret is this workspace's alone");
  // D claiming an old link of A's keeps nothing, and the index stays A's.
  const d = seeded(w, "wsD");
  await assert.rejects(carry(d, await row("s1")), /another workspace/);
  assert.equal(d.store.shareLinks.carried(), false);
  assert.equal((await w.opened(await old("s1"))).view.path, "q1.md");
});

test("3: a tampered workspace id looks like a missing share", async () => {
  const w = world();
  const [{ token }] = await carry(seeded(w, "wsA"), await row("s1"));
  await carry(seeded(w, "wsZ"));
  assert.deepEqual(await w.opened(await shareLinkToken(KEY, "wsA", "s2")), NOTHING);
  assert.deepEqual(await w.opened(token.replace("cst1.wsA.", "cst1.wsZ.")), NOTHING);
  for (const bad of [`${token}x`, token.slice(1), "cst1..x", "", "A".repeat(64), null]) assert.equal(await w.opened(bad), null);
  assert.equal(await w.opened(await old("never")), null);
});

test("4: the team's link is the way to a note for a member who can read it there, and nothing for anybody else", async () => {
  const w = world();
  const a = seeded(w, "wsA");
  await carry(a, await row("q1", { audience: "members" }), await row("held", { audience: "members", entryId: NOTE(5) }), await row("dir", { audience: "members", entryId: NOTE(2), entryKind: "folder", entryPath: "plans" }));
  const to = async (word, userId, more = {}) => (await w.opened(await old(word), { userId, ...more })).view;
  assert.deepEqual(await to("q1", "u-member"), { opens: "place", path: "plans/q1.md", kind: "note" });
  for (const nobody of [null, "u-x"]) for (const word of ["q1", "held", "dir"]) assert.equal(await to(word, nobody), null);
  assert.equal(await to("held", "u-member"), null, "held back from them, its place is too");
  assert.deepEqual(await to("held", "u-two"), { opens: "place", path: "plans/held.md", kind: "note" });
  assert.deepEqual(await to("dir", "u-member", { path: "plans/q2.md" }), { opens: "place", path: "plans/q2.md", kind: "note" });
  assert.equal(await to("dir", "u-member", { path: "plans/secret/salary.md" }), null);
});

test("a link made for one person gives that person the note, wherever it is kept, and nobody else anything", async () => {
  const w = world();
  const a = seeded(w, "wsA");
  const links = await carry(
    a,
    await row("s1", { audience: "named", person: { kind: "user", id: "u-lk" }, recipient: "@lk", entryId: NOTE(5), slug: "lk" }),
    await row("s2", { audience: "named", person: { kind: "email", id: "ann@example.com" }, recipient: "ann@example.com" }),
    await row("nobody", { audience: "named", person: null, recipient: "@free", entryId: NOTE(5) }),
    await row("folder", { audience: "named", person: { kind: "user", id: "u-lk" }, entryId: NOTE(3), entryKind: "folder", entryPath: "plans/secret" }),
  );
  assert.throws(() => a.store.shareLinks.put({ ...a.store.shareLinks.get(links[0].shareId), audience: "anyone" }), /only a link made for somebody/);
  const to = async (word, more = {}) => (await w.opened(await old(word), more)).view;
  const view = await to("s1", { userId: "u-lk" });
  assert.deepEqual([view.opens, view.path, view.text, view.mayEdit], ["content", "held.md", "# Q5\n", false], "naming somebody is the yes, for a note the team cannot see");
  for (const more of [{}, { userId: "u-x" }, { userId: "u-owner" }, { emails: ["lk"] }, { userId: "u-x", emails: ["u-lk"] }]) assert.equal(await to("s1", more), null, JSON.stringify(more));
  assert.equal((await a.ask("ws.sharelinks.open", { slug: "lk", userId: "u-x" })).view, null, "a guessed name says nothing");
  assert.equal(await to("s1", { userId: "u-lk", path: "plans/q1.md" }), null, "the note itself and no other");
  assert.equal((await to("s2", { userId: "u-x", emails: ["b@example.com", " Ann@Example.com"] })).path, "q1.md");
  assert.equal(await to("s2", { userId: "u-next", emails: ["ann@example.com"] }), null, "ATTACK: whoever holds the address after its first account");
  assert.equal(await to("s2", { emails: ["ann@example.com"] }), null, "an address is read only beside its account");
  assert.equal(await to("s2", { userId: "ann@example.com" }), null);
  for (const more of [{ userId: "u-lk", emails: ["free"] }, { userId: "null" }]) assert.equal(await to("nobody", more), null);
  assert.deepEqual([links[0].recipient, "person" in links[0]], ["@lk", false], "its owner sees what they typed, not whose account it is");
  assert.ok((await make(a, { path: "plans/q1.md", audience: "named" })).error, "nobody makes another");
  for (const path of ["plans/secret", "plans/secret/salary.md"]) assert.equal(await to("folder", { userId: "u-lk", path }), null, "a folder was never one person's");
  // Theirs, and they edit here, but the team cannot see it: they read it here and are not sent to a note shut to them.
  a.store.shareLinks.put({ ...a.store.shareLinks.get(links[0].shareId), person: { kind: "user", id: "u-editor" } });
  assert.deepEqual([(await to("s1", { userId: "u-editor" })).mayEdit, (await to("s1", { userId: "u-editor" })).path], [false, "held.md"]);
  a.store.shareLinks.put({ ...a.store.shareLinks.get(links[0].shareId), person: { kind: "user", id: "u-lk" } });
  a.store.rows.putRules({ ...RULES, accessVersion: 2, folders: [...RULES.folders, { prefix: "tex/groups", visibility: SEALED }] });
  a.store.rows.put([{ id: "wsA-r5", noteId: NOTE(5), path: "tex/groups/x/held.md", kind: "file", at: 20 }]);
  assert.equal(await to("s1", { userId: "u-lk" }), null, "moved into a sealed chat home, it is only that chat's");
  // In the trash, or ended, it is nobody's.
  a.store.rows.put([{ id: "wsA-r1", noteId: NOTE(1), path: ".context/trash/q1.md", kind: "file", at: 20 }]);
  assert.equal(await to("s2", { userId: "u-x" }), null);
  a.store.rows.put([{ id: "wsA-r5", noteId: NOTE(5), path: "plans/held.md", kind: "file", at: 30 }]);
  assert.notEqual(await to("s1", { userId: "u-lk" }), null);
  await change(a, "end", { shareId: links[0].shareId });
  assert.equal(await to("s1", { userId: "u-lk" }), null);
});

test("5: a folder link still narrows through the live rows", async () => {
  const w = world();
  const a = seeded(w, "wsA");
  await carry(a, await row("f", { entryId: NOTE(2), entryPath: "plans", entryKind: "folder" }), await row("n", { entryId: NOTE(7) }), await row("h", { entryId: NOTE(5) }));
  // Two notes the whole team reads, beside the folder and under a name like it.
  a.store.rows.put([{ id: "wsA-x1", noteId: NOTE(41), path: "other/q1.md", kind: "file", at: 10 }, { id: "wsA-x2", noteId: NOTE(42), path: "plansX/q1.md", kind: "file", at: 10 }]);
  for (const n of [41, 42]) a.store.objects.put(`notes/${NOTE(n)}.md`, new TextEncoder().encode("# Out\n"), {});
  a.store.rows.putRules({ ...RULES, accessVersion: 2, folders: [...RULES.folders, { prefix: "other", visibility: "team" }, { prefix: "plansX", visibility: "team" }] });
  const folder = await old("f");
  const at = async (path, more = {}) => (await w.opened(folder, { path, ...more }))?.view ?? null;
  const top = await at("plans");
  assert.deepEqual([top.kind, top.text, top.entries], ["folder", null, [{ path: "plans/q1.md", name: "q1.md", kind: "file" }, { path: "plans/q2.md", name: "q2.md", kind: "file" }]]);
  assert.deepEqual([(await at("plans/q1.md")).path, (await at("plans/q1.md")).entryPath], ["plans/q1.md", "plans"]);
  // Nor for an owner who follows it: a link shows what it shows everybody.
  for (const userId of [null, "u-owner"]) for (const path of ["plans/secret/salary.md", "plans/secret", "plans/held.md", "plans/design/logo.md", "other/q1.md", "plansX/q1.md", "plans/gone.md", "plans/../plans/held.md"]) assert.equal(await at(path, { userId }), null, path);
  a.store.rows.putRules({ ...RULES, accessVersion: 3, notes: [...RULES.notes, { path: "plans/q1.md", visibility: "private" }] });
  assert.equal(await at("plans/q1.md"), null, "the live rows decide");
  assert.equal((await w.opened(await old("n"))).view.path, "q2.md");
  assert.deepEqual(await w.opened(await old("n"), { path: "plans/q1.md" }), NOTHING);
  assert.deepEqual(await w.opened(await old("h")), NOTHING, "a public link never opens a note held back");
});

test("a public link gives the note and not the talk about it, and never a locked one", async () => {
  const w = world();
  const a = seeded(w, "wsA");
  const put = (n, body) => a.store.objects.put(`notes/${NOTE(n)}.md`, new TextEncoder().encode(body), {});
  const [q1] = await carry(a, await row("q1"), await row("q2", { entryId: NOTE(7) }));
  put(1, commented("# Q1\n\nThe plan.\n"));
  const { view } = await w.opened(q1.token, { userId: "u-editor" });
  assert.equal(view.text.includes("secret remark"), false);
  assert.deepEqual([view.path, view.mayEdit, view.text.includes("The plan.")], ["plans/q1.md", true, true], "an editor is told where it is");
  assert.deepEqual([(await w.opened(q1.token, { userId: "u-member" })).view.path, (await w.opened(q1.token)).view.mayEdit], ["q1.md", false]);
  put(7, renderEncryptedNote({ recipients: [] }));
  assert.deepEqual(await w.opened(await old("q2")), NOTHING);
  assert.equal((await make(a, { path: "plans/q2.md", audience: "anyone" })).code, "encrypted");
  a.store.objects.delete(`notes/${NOTE(1)}.md`);
  assert.deepEqual(await w.opened(q1.token), NOTHING);
});

test("6: an old link keeps working after the carry, and follows its note", async () => {
  const w = world();
  const a = seeded(w, "wsA");
  assert.equal(await w.opened(await old("s1")), null);
  await carry(a, await row("s1"));
  a.store.rows.put([{ id: "wsA-r1", noteId: NOTE(1), path: "plans/renamed.md", kind: "file", at: 20 }, { id: "wsA-r9", noteId: NOTE(9), path: "plans/q1.md", kind: "file", at: 21 }]);
  assert.equal((await w.opened(await old("s1"))).view.path, "renamed.md", "never the note now at its old place");
  a.store.rows.put([{ id: "wsA-r1", noteId: NOTE(1), path: ".context/trash/q1.md", kind: "file", at: 30 }]);
  assert.deepEqual(await w.opened(await old("s1")), NOTHING, "in the trash it opens for nobody");
});

test("two notes that hold one id are neither's link", async () => {
  const w = world();
  const a = seeded(w, "wsA");
  await carry(a, await row("s1"));
  a.store.rows.put([{ id: "wsA-twin", noteId: NOTE(1), path: "plans/twin.md", kind: "file", at: 20 }]);
  assert.deepEqual(await w.opened(await old("s1")), NOTHING);
});

test("a link stands only while whoever made it is an owner, and while the notes are here", async () => {
  const w = world();
  const a = seeded(w, "wsA");
  await carry(a, await row("s1"), await row("s2", { sharedBy: "u-editor" }));
  const token = await old("s1");
  assert.deepEqual(await w.opened(await old("s2")), NOTHING);
  const expiring = a.store.shareLinks.list().find((link) => link.title === "s1");
  a.store.shareLinks.put({ ...expiring, expiresAt: 1 });
  assert.deepEqual(await w.opened(token), NOTHING, "past its end");
  a.store.shareLinks.put(expiring);
  a.store.hosting.place = "mac";
  assert.deepEqual(await w.opened(token), NOTHING);
  a.store.hosting.place = null;
  assert.equal((await w.opened(token)).view.path, "q1.md");
  a.store.members.put("members", [{ userId: "u-owner", personalWorkspaceId: "p-u-owner", role: "member", groups: [], at: 9 }]);
  assert.deepEqual(await w.opened(token), NOTHING);
});

test("nothing is answered before the links are here, and a carry that fails leaves none and is asked again", async () => {
  const w = world();
  const bare = w.workspace("wsA");
  bare.store.takeShareLinks = async () => assert.fail("its notes are not here");
  assert.deepEqual(await bare.ask("ws.sharelinks.list", { by: "u-owner" }), { carried: false });
  const a = seeded(w, "wsB");
  const tokenHash = await shareTokenHash(await old("s1"));
  // With no way to ask the control plane, there is nothing to say yet.
  assert.deepEqual(await a.ask("ws.sharelinks.open", { tokenHash }), { served: false, held: false });
  assert.deepEqual(await make(a, { path: "plans/q1.md", audience: "anyone" }), { carried: false });
  // Nor are they taken from it while the notes are away, or with no key to make their tokens with: taking them ends them there.
  a.store.takeShareLinks = async () => assert.fail("taken too early");
  a.store.hosting.place = "held";
  assert.deepEqual(await a.ask("ws.sharelinks.open", { tokenHash }), { served: false, held: false });
  a.store.hosting.place = null;
  a.store.shareKey = "short";
  await assert.rejects(a.ask("ws.sharelinks.open", { tokenHash }), /gateway's key/);
  a.store.shareKey = KEY;
  const good = await row("s1");
  let asked = 0;
  const answers = [async () => { throw new Error("no answer"); }, async () => "nothing", async () => [good, { ...good, title: "twin" }], async () => [good]];
  a.store.takeShareLinks = async (workspaceId) => (assert.equal(workspaceId, "wsB"), await answers[asked++]());
  await assert.rejects(a.ask("ws.sharelinks.open", { tokenHash }), /no answer/);
  for (let n = 0; n < 2; n += 1) assert.ok((await a.ask("ws.sharelinks.open", { tokenHash })).error);
  assert.deepEqual([a.store.shareLinks.list().length, a.store.shareLinks.carried()], [0, false]);
  // Whoever asks meanwhile waits for the one carry.
  const both = await Promise.all([a.ask("ws.sharelinks.open", { tokenHash }), a.ask("ws.sharelinks.open", { tokenHash })]);
  assert.deepEqual(both.map(({ view }) => view?.path), ["q1.md", "q1.md"]);
  assert.equal(asked, 4);
});

test("only an owner sees, makes or changes a link", async () => {
  const w = world();
  const a = seeded(w, "wsA");
  const [{ shareId }] = await carry(a, await row("s1"));
  for (const by of ["u-editor", "u-member", "u-stranger", "", undefined]) {
    assert.deepEqual(await a.ask("ws.sharelinks.list", { by }), { carried: true, ok: false, code: "not_found" });
    assert.equal((await change(a, "make", { link: { path: "plans/q2.md", audience: "anyone" } }, by ?? "")).ok, false);
    for (const [kind, more] of [["end", {}], ["name", { slug: "q1" }], ["collect", { on: true }]]) assert.equal((await change(a, kind, { shareId, ...more }, by ?? "")).ok, false);
  }
  const { links } = await a.ask("ws.sharelinks.list", { by: "u-two" });
  assert.deepEqual(links.map((link) => [link.shareId, link.entryPath, link.collecting, link.token.startsWith("cst1.wsA.")]), [[shareId, "plans/q1.md", false, true]]);
  assert.equal(JSON.stringify(links).includes("Hash"), false, "a hash is this object's own");
});

test("making a link twice is one share, and what is not said stays as it was", async () => {
  const w = world();
  const a = seeded(w, "wsA");
  await carry(a);
  const first = await make(a, { path: "plans/q1.md", audience: "anyone", collect: true, cap: 7, showTitle: false });
  assert.deepEqual([first.made, first.link.title, first.link.sharedBy], [true, "Q1", "u-owner"]);
  a.store.rows.put([{ id: "wsA-r1", noteId: NOTE(1), path: "plans/moved.md", kind: "file", at: 20 }]);
  const again = await make(a, { path: "plans/moved.md", audience: "anyone" }, "u-two");
  assert.deepEqual([again.made, again.link.token, again.link.collecting, again.link.cap, again.link.showTitle, again.link.title], [false, first.link.token, true, 7, false, "Moved"]);
  assert.equal((await make(a, { path: "plans/moved.md", audience: "members" })).made, true, "the team's link is another");
  // Taken back and made again: a new link.
  await change(a, "end", { shareId: first.link.shareId });
  const anew = await make(a, { path: "plans/moved.md", audience: "anyone", shareId: first.link.shareId });
  assert.equal(anew.link.collecting, false);
  assert.deepEqual(await w.opened(first.link.token), NOTHING);
  for (const path of ["plans/none.md", ".context/privacy.md"]) assert.equal((await make(a, { path, audience: "anyone" })).code, "not_found");
  assert.equal((await make(a, { path: "plans", kind: "folder", audience: "anyone", collect: true })).code, "collect_needs_a_note");
  assert.equal((await make(a, { path: "plans/q2.md", audience: "members", collect: true })).code, "collect_needs_a_link");
});

test("a public link is made only to what the team already sees, and a folder's only by saying so", async () => {
  const w = world();
  const a = seeded(w, "wsA");
  await carry(a);
  a.store.rows.put([{ id: "wsA-f1", noteId: NOTE(21), path: "plans/pay.pdf", kind: "file", at: 10 }, { id: "wsA-f2", noteId: null, path: "plans/bare", kind: "folder", at: 10 }]);
  const code = async (path, more = {}) => (await make(a, { path, audience: "anyone", ...more })).code ?? "made";
  assert.deepEqual([await code("plans/held.md"), await code("plans/secret", { kind: "folder" }), await code("plans/design/logo.md")], ["not_team_visible", "not_team_visible_folder", "not_team_visible"]);
  assert.deepEqual([await code("plans/pay.pdf"), await code("plans"), await code("plans/q1.md", { kind: "folder" }), await code("plans", { kind: "folder" }), await code("plans")], ["not_shareable", "not_shareable", "not_shareable", "made", "made"]);
  assert.equal((await make(a, { path: "plans/held.md", audience: "members" })).ok, true, "the team's link shows nobody anything, so it is made anywhere");
  // A folder with no id of its own is followed by its row, and goes on being when it gets one.
  const bare = await make(a, { path: "plans/bare", audience: "members" });
  a.store.rows.put([{ id: "wsA-f2", noteId: NOTE(22), path: "plans/bare2", kind: "folder", at: 20 }]);
  assert.equal((await make(a, { path: "plans/bare2", audience: "members" })).link.shareId, bare.link.shareId, "it is still that folder's link");
  assert.equal(named(await carry(a), "Bare2").entryPath, "plans/bare2");
});

test("a workspace has so many links, and one more is refused", async () => {
  const w = world();
  const a = seeded(w, "wsA");
  const links = await carry(a, ...(await Promise.all(Array.from({ length: 100 }, (_, n) => row(`s${n}`, { entryId: `gone-${n}` })))));
  assert.equal((await make(a, { path: "plans/q1.md", audience: "anyone" })).code, "too_many");
  a.store.shareLinks.put({ ...a.store.shareLinks.get(links[0].shareId), expiresAt: 1 });
  assert.equal((await make(a, { path: "plans/q2.md", audience: "anyone" })).ok, true, "one past its end takes no place");
});

test("a short name is one link's, and is free again after it", async () => {
  const w = world();
  const a = seeded(w, "wsA");
  const links = await carry(a, await row("s1"), await row("s2", { entryId: NOTE(7) }), await row("s3", { audience: "members", slug: "team" }));
  const id = (title) => named(links, title).shareId;
  const name = async (title, slug) => await change(a, "name", { shareId: id(title), slug });
  const at = async (slug) => (await a.ask("ws.sharelinks.open", { slug })).view?.path ?? null;
  assert.equal((await name("s1", "intake")).ok, true);
  assert.equal((await name("s2", "intake")).code, "taken");
  assert.equal(await at("intake"), "q1.md");
  assert.deepEqual([await at("nobody"), await at("team")], [null, null], "a name is a place, never a pass");
  for (const slug of ["Intake!", "-x", "projects"]) assert.equal((await name("s1", slug)).code, "bad_name", slug);
  assert.equal((await name("s1", null)).was, "intake");
  assert.equal((await name("s2", "intake")).ok, true);
  await change(a, "end", { shareId: id("s2") });
  assert.equal(await at("intake"), null);
});

test("a link past its end holds nothing: not its note and not its name", async () => {
  const w = world();
  const a = seeded(w, "wsA");
  const [first] = await carry(a, await row("s1", { expiresAt: Date.now() + 60_000, slug: "intake" }));
  a.store.shareLinks.put({ ...a.store.shareLinks.get(first.shareId), expiresAt: 1 });
  assert.deepEqual(await carry(a), []);
  const next = await make(a, { path: "plans/q1.md", audience: "anyone" });
  assert.equal(next.made, true);
  assert.equal((await change(a, "name", { shareId: next.link.shareId, slug: "intake" })).ok, true);
  assert.equal((await a.ask("ws.sharelinks.open", { slug: "intake" })).view.path, "q1.md");
  const switchOn = async (link) => (await change(a, "collect", { shareId: (await make(a, link)).link.shareId, on: true })).code;
  assert.deepEqual([await switchOn({ path: "plans/q1.md", audience: "members" }), await switchOn({ path: "plans", kind: "folder", audience: "anyone" })], ["collect_needs_a_link", "collect_needs_a_note"]);
});

test("a card says the title its owner chose, and only for a link that stands", async () => {
  const w = world();
  const a = seeded(w, "wsA");
  a.store.rows.put([{ id: "wsA-r8", noteId: NOTE(8), path: "plans/Big Plan.page.md", kind: "file", at: 10 }]);
  await carry(
    a,
    await row("Q1", { slug: "q1" }),
    await row("For Lk", { audience: "named", slug: "lk" }),
    await row("Big plan", { audience: "members", entryId: NOTE(8), cover: "old.png" }),
    await row("Plans", { audience: "members", entryId: NOTE(2), entryKind: "folder", entryPath: "plans" }),
    await row("Plans for all", { entryId: NOTE(2), entryKind: "folder", entryPath: "plans", slug: "all" }),
    await row("Hidden", { entryId: NOTE(7), showTitle: false, slug: "hidden" }),
    await row("Held", { entryId: NOTE(5), audience: "members" }),
  );
  const card = async (fields) => (await a.ask("ws.sharelinks.card", fields)).card;
  assert.deepEqual(await card({ slug: "q1" }), { title: "Q1", openToAnyone: true, kind: "note", children: [], cover: null });
  assert.equal(await card({ slug: "lk" }), null, "a name anyone can guess says nothing of a person's link");
  assert.equal((await card({ tokenHash: await shareTokenHash(await old("For Lk")) })).title, "For Lk");
  await a.ask("ws.sharelinks.cover", { noteId: NOTE(8), leaf: "new.png" });
  assert.equal((await card({ path: "plans/Big Plan.page.md" })).cover, "new.png");
  assert.equal((await card({ path: "plans/big-plan.page.md" }))?.title, "Big plan", "its clean address finds it");
  const folder = await card({ path: "plans" });
  assert.deepEqual([folder.kind, folder.children], ["folder", ["Big Plan.page.md", "q1.md", "q2.md"]], "what the team sees in it now, and nothing held back");
  assert.deepEqual([(await card({ slug: "all" })).kind, (await card({ slug: "all" })).children], ["folder", []], "only the team's card names what is inside");
  for (const path of ["plans/q1.md", "plans/held.md", "plans/none.md"]) assert.equal(await card({ path }), null, `${path}: nothing for a guessed address`);
  assert.equal(await card({ slug: "hidden" }), null);
});

test("a form's link takes answers to its cap, and says once when it nears it", async () => {
  const w = world();
  const a = seeded(w, "wsA");
  const [{ shareId }] = await carry(a, await row("s1", { slug: "form", collect: true, cap: 5, collected: 2 }), await row("s2", { entryId: NOTE(7), slug: "read" }), await row("s3", { slug: "theirs", collect: true, sharedBy: "u-two" }));
  const take = async (slug = "form") => await a.ask("ws.sharelinks.take", { slug });
  assert.equal((await take()).near, null);
  assert.deepEqual((await take()).near, { shareId, sharedBy: "u-owner", collected: 4, cap: 5 });
  assert.deepEqual(await take(), { served: true, taken: true, path: "plans/q1.md", slug: "form", near: null }, "where its form is now, for the answer to be filed");
  assert.deepEqual(await take(), { served: true, taken: false });
  assert.deepEqual(await take("read"), { served: true, taken: null });
  assert.equal((await a.ask("ws.sharelinks.open", { slug: "form" })).view.collecting, true);
  await change(a, "collect", { shareId, on: false });
  assert.deepEqual(await take(), { served: true, taken: null });
  await change(a, "collect", { shareId, on: true });
  assert.deepEqual(await take(), { served: true, taken: false }, "switched back on, it is as full as it was");
  // A link that no longer stands takes nothing.
  assert.equal((await take("theirs")).taken, true);
  a.store.members.put("members", [{ userId: "u-two", personalWorkspaceId: "p-u-two", role: "editor", groups: [], at: 9 }]);
  assert.equal((await take("theirs")).taken, null);
});

test("a form's link takes nothing once the team cannot see its note", async () => {
  const w = world();
  const a = seeded(w, "wsA");
  await carry(a, await row("held", { entryId: NOTE(5), slug: "held", collect: true }), await row("trash", { entryId: NOTE(7), slug: "trash", collect: true }));
  a.store.rows.put([{ id: "wsA-r7", noteId: NOTE(7), path: ".context/trash/q2.md", kind: "file", at: 20 }]);
  for (const slug of ["held", "trash"]) assert.equal((await a.ask("ws.sharelinks.take", { slug })).taken, null, slug);
});

test("a private folder's link still opens the team's notes inside it, and nothing else there", async () => {
  const w = world();
  const a = seeded(w, "wsA");
  a.store.rows.put([
    { id: "wsA-p1", noteId: NOTE(11), path: "pay", kind: "folder", at: 10 },
    { id: "wsA-p2", noteId: NOTE(1), path: "pay/open/a.md", kind: "file", at: 10 },
    { id: "wsA-p3", noteId: NOTE(13), path: "pay/b.md", kind: "file", at: 10 },
    { id: "wsA-p4", noteId: NOTE(14), path: "pay/shut/c.md", kind: "file", at: 10 },
  ]);
  a.store.rows.remove(["wsA-r1"], 11);
  a.store.rows.putRules({ ...RULES, accessVersion: 2, folders: [...RULES.folders, { prefix: "pay", visibility: "private" }, { prefix: "pay/open", visibility: "team" }] });
  await carry(a, await row("f", { entryId: NOTE(11), entryPath: "pay", entryKind: "folder" }));
  const at = async (path) => (await w.opened(await old("f"), { path })).view?.kind ?? null;
  assert.equal(await at("pay"), "folder");
  assert.equal(await at("pay/open"), "folder", "a folder no row names, only its note");
  assert.equal(await at("pay/open/a.md"), "note");
  for (const path of ["pay/b.md", "pay/shut", "pay/shut/c.md", "pay/none", "pay/open/", "pay/open/a"]) assert.equal(await at(path), null, path);
  a.store.rows.putRules({ ...RULES, accessVersion: 3, folders: [...RULES.folders, { prefix: "pay", visibility: "private" }] });
  assert.equal(await at("pay"), null, "nothing in it is the team's any more");
});

test("the carry keeps what the control plane holds and this table would not", async () => {
  const w = world();
  const a = seeded(w, "wsA");
  const said = [];
  a.store.log = (event, fields) => said.push([event, fields]);
  await carry(
    a,
    await row("s1", { slug: "intake" }),
    await row("s2", { slug: "intake", entryId: NOTE(7) }),
    await row("s3", { expiresAt: 1, slug: "old" }),
    await row("s4", { entryId: null, entryPath: "plans", audience: "members" }),
    await row("s5", { entryId: null, entryPath: "plans/q2.md", audience: "members" }),
    await row("s6", { entryId: null, entryPath: "plans/gone.md" }),
    await row("s7", { entryId: NOTE(99) }),
    await row("s8", { entryId: null, entryPath: "plans", collect: true }),
    { ...(await row("s9")), token: await old("s9") },
  );
  assert.deepEqual(said, [["share_links_carried", { count: 7, refused: 1, lost: 3, named: 0, nobody: 0 }]]);
  const kept = (title) => named(a.store.shareLinks.list(), title) ?? null;
  assert.deepEqual([kept("s1").slug, kept("s2").slug, kept("s3")], ["intake", null, null]);
  assert.deepEqual([kept("s4").entryKind, kept("s4").entryId, kept("s5").entryId, kept("s6").entryId, kept("s8").entryId], ["folder", NOTE(2), NOTE(7), null, null], "a note's link never becomes a folder's");
  assert.deepEqual(await w.opened(await old("s6")), NOTHING);
});

test("a typed address learns of nothing it could have guessed, and nothing the team can't read", async () => {
  const w = world();
  const a = seeded(w, "wsA");
  a.store.rows.put([
    { id: "wsA-g1", noteId: NOTE(31), path: "1-projects", kind: "folder", at: 10 },
    { id: "wsA-g2", noteId: NOTE(32), path: "1-projects/README.md", kind: "file", at: 10 },
    { id: "wsA-g6", noteId: NOTE(36), path: "1-projects/About.md", kind: "file", at: 10 },
    { id: "wsA-g3", noteId: NOTE(33), path: "plans/Two Words.md", kind: "file", at: 10 },
    { id: "wsA-g4", noteId: NOTE(34), path: "plans/two words.md", kind: "file", at: 10 },
    { id: "wsA-g5", noteId: NOTE(35), path: "plans/Cover.page.md", kind: "file", at: 10 },
  ]);
  const rules = { ...RULES, folders: [...RULES.folders, { prefix: "1-projects", visibility: "team" }] };
  a.store.rows.putRules({ ...rules, accessVersion: 2 });
  const team = async (word, entryId, more = {}) => await row(word, { audience: "members", entryId, ...more });
  const links = await carry(a, await team("g1", NOTE(31), { entryKind: "folder", entryPath: "1-projects" }), await team("g2", NOTE(32)), await team("g7", NOTE(36)), await team("g3", NOTE(33)), await team("g3b", NOTE(33), { entryPath: "plans/was.md" }), await team("g5", NOTE(35), { cover: "c.png" }), await team("g6", NOTE(1), { expiresAt: Date.now() + 60_000 }));
  const held = (title) => a.store.shareLinks.get(named(links, title).shareId);
  const card = async (fields) => (await a.ask("ws.sharelinks.card", fields)).card;
  for (const path of ["1-projects", "1-projects/README.md", "1-projects/readme.md", "1-projects/about.md"]) assert.equal(await card({ path }), null, path);
  assert.equal((await card({ path: "plans/two-words.md" })).title, "g3", "two links over one note are one note");
  a.store.shareLinks.put({ ...held("g3b"), entryId: NOTE(34) });
  assert.equal(await card({ path: "plans/two-words.md" }), null, "two notes that clean to one address are neither");
  const page = { tokenHash: await shareTokenHash(named(links, "g5").token) };
  assert.deepEqual([(await card({ path: "plans/Cover.page.md" })).cover, (await card(page)).cover], ["c.png", "c.png"]);
  a.store.rows.putRules({ ...rules, accessVersion: 3, notes: [...RULES.notes, { path: "plans/Cover.page.md", visibility: "private" }] });
  assert.equal(await card({ path: "plans/Cover.page.md" }), null, "moved or made private, its place is nobody's to learn");
  assert.deepEqual([(await card(page)).title, (await card(page)).cover], ["g5", null], "who holds the link sees its title, never its picture");
  assert.notEqual(await card({ path: "plans/q1.md" }), null);
  a.store.shareLinks.put({ ...held("g6"), expiresAt: 1 });
  assert.equal(await card({ path: "plans/q1.md" }), null);
});

test("the control plane's door opens, lists and changes no share link; what names nobody passes", async () => {
  const { OPEN, CARD, ...open } = SHARE_OPEN_OPS;
  assert.deepEqual(Object.keys(open).sort(), ["COVER", "NAMED", "PUBLIC", "TAKE"]);
  const shut = ["share.index.set", "share.index.get", ...Object.values(SHARE_LINK_OPS), OPEN, CARD];
  for (const op of [...shut, ...Object.values(open)]) {
    const request = new Request("https://gw/internal/workspace-store", {
      method: "POST",
      headers: { Authorization: "Bearer s3cret-for-test", "x-workspace-ticket": "t", "x-tex-call": encodeURIComponent(JSON.stringify({ op })) },
      body: "{}",
    });
    const response = await handleWorkspaceStoreDoor(request, { GATEWAY_SECRET: "s3cret-for-test" }, { controlPlane: { openTexStoreTicket: async () => ({ workspaceId: "wsA", owners: [] }) } });
    // Past the door there is no object in this test, which answers 503.
    assert.equal(response.status, shut.includes(op) ? 403 : 503, op);
  }
});

test("a short name's audience and the workspace's public notes are told without opening anything", async () => {
  const w = world();
  const a = seeded(w, "wsA");
  await carry(a, await row("s1", { slug: "q1" }), await row("s2", { slug: "team", audience: "members" }), await row("s3", { slug: "over", expiresAt: 1 }), await row("s4", { entryId: NOTE(5), entryPath: "plans/held.md", slug: "held" }), await row("s5", { entryId: NOTE(2), entryPath: "plans", entryKind: "folder", slug: "all" }), await row("s6", { entryId: NOTE(7), sharedBy: "u-editor", slug: "not-owner" }));
  const audience = async (slug) => (await a.ask("ws.sharelinks.named", { slug })).audience;
  assert.deepEqual([await audience("q1"), await audience("team"), await audience("all"), await audience("over"), await audience("not-owner"), await audience("none")], ["anyone", "members", "anyone", null, null, null]);
  const { links } = await a.ask("ws.sharelinks.public");
  assert.deepEqual(links.map(({ path }) => path), ["plans/q1.md"], "the one note anyone can open: no folder, no team's link, nothing held back or no owner's");
  assert.equal((await w.opened(links[0].token)).view.text, "# Q1\n");
});

test("a link that reaches somebody outside is told for the notes it opens", async () => {
  const w = world();
  const a = seeded(w, "wsA");
  const outside = async (...ids) => await linkedOutsideHere(a.store, ids, 10);
  a.store.takeShareLinks = async () => { throw new Error("away"); };
  assert.equal(await outside(NOTE(1)), null, "nothing is said while the links are not here");
  delete a.store.takeShareLinks;
  await carry(
    a,
    await row("s1", { expiresAt: 8_000_000_000_000 }),
    await row("s2", { entryId: NOTE(7), entryPath: "plans/q2.md", audience: "members" }),
    await row("s3", { entryId: NOTE(5), entryPath: "plans/held.md", audience: "named", person: { kind: "user", id: "u-member" } }),
    await row("s4", { entryId: NOTE(6), entryPath: "plans/design/logo.md", audience: "named", person: { kind: "user", id: "u-out" } }),
    await row("s5", { entryId: null, entryPath: "plans/gone.md", audience: "named", person: null }),
  );
  assert.deepEqual([await outside(NOTE(1)), await outside("plans/q1.md"), await outside("x", NOTE(6)), await outside("plans/gone.md")], [true, true, true, true]);
  assert.deepEqual([await outside(NOTE(7)), await outside(NOTE(5)), await outside(), await outside("plans")], [false, false, false, false]);
  assert.equal(await linkedOutsideHere(a.store, [NOTE(1)], 8_000_000_000_001), false, "past its end");
});
