/**
 * The original of a converted page follows its note as people lose it (`src/workspaceStore/pageCopies.js`,
 * `docs/decisions/app-and-console/pages.md`, "The original stays no wider than its note"). Made-up ids.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import { encryptNoteForPassphrase } from "../src/encryption/passphrase.js";
import { toBase64, toBase64Url } from "../src/encryption/primitives.js";
import { encryptNote } from "../src/encryption/workspace.js";
import { pageCopies, passphraseOnly } from "../src/workspaceStore/pageCopies.js";
import { HELD, NORA, NOTE, object, OPEN, WS } from "./pushedObject.mjs";

const COPY = "0190aaaa-0000-7000-8000-00000000000c";
const AT = "archive/pages/areas/plan.page.md";
const ARCHIVE = { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] };
const TEAM = { ...HELD, base: "team" };
const ORIGINAL = { token: COPY, kind: "file", path: AT, base: "team", grantees: [] };
const person = (id, role = "view") => ({ kind: "user", id, role });

/** `areas/plan.md`, made from the page whose original is at `AT`, both the team's unless said otherwise. */
async function converted({ note = TEAM, original = ORIGINAL, tied = true } = {}) {
  const o = await object(note);
  o.store.pageCopies = pageCopies(o.store.sql);
  o.store.rows.put([
    { id: "row-archive", path: "archive", kind: "folder", at: 1 },
    { id: "row-copy", noteId: COPY, path: AT, kind: "file", storageKey: `notes/${COPY}.md`, etag: "e2", at: 1 },
  ]);
  const rows = [OPEN, ARCHIVE, note, original];
  await o.push(200, { rows });
  const now = Date.now();
  const tie = () => o.write("ws.write.pageCopy", { note: "areas/plan.md", copy: AT, actor: { role: "owner" } }, now);
  if (tied) await tie();
  const access = (path, change, at = now + 10) => o.write("ws.write.access", { path, ...change, actor: NORA }, at);
  const list = () => (o.store.access.set().rows.find((row) => row.token === COPY)?.grantees ?? []).map((grantee) => grantee.id);
  const queued = () => o.store.mirror.pending().map((item) => item.change).filter((change) => change.op === "access" && change.record.noteId === COPY);
  return { ...o, rows, now, tie, access, list, queued, original: (audience) => o.seen(AT, audience) };
}

test("a note made private takes its original with it, here and in the control plane, and opened again leaves it", async () => {
  const o = await converted();
  assert.equal(o.original(), "team");
  await o.access("areas/plan.md", { base: "private" });
  assert.equal(o.original(), "private");
  assert.equal(o.queued().length, 1);
  assert.equal(o.queued()[0].record.base, "private");
  await o.access("areas/plan.md", { base: "team" }, o.now + 20);
  assert.equal(o.seen("areas/plan.md"), "team");
  assert.equal(o.original(), "private");
});

test("a note its folder takes from the team takes its original with it", async () => {
  const o = await converted({ note: { ...HELD, base: null, grantees: [] } });
  assert.equal(o.seen("areas/plan.md"), "team");
  await o.access("areas", { base: "private" });
  assert.equal(o.original(), "private");
});

test("a note moved where the team may not look takes its original with it", async () => {
  const o = await converted({ note: { ...HELD, base: null, grantees: [] } });
  o.store.rows.put([{ id: "row-own", path: "own", kind: "folder", at: 1 }]);
  await o.rename("areas/plan.md", "own/plan.md", o.now + 10);
  assert.equal(o.seen("own/plan.md"), "private");
  assert.equal(o.original(), "private");
});

test("a rename among the team's folders leaves the original the team's", async () => {
  const o = await converted();
  await o.rename("areas/plan.md", "areas/later.md", o.now + 10);
  assert.equal(o.original(), "team");
  assert.equal(o.queued().length, 0);
});

test("a note in the trash takes its original with it, and brought back leaves it", async () => {
  const o = await converted();
  const said = await o.write("ws.write.trash", { path: "areas/plan.md", scope: "private", groups: [], userId: "u1" }, o.now + 10);
  assert.equal(o.original(), "private");
  await o.write("ws.write.restore", { from: said.to, to: "areas/plan.md", scope: "private", groups: [], userId: "u1" }, o.now + 20);
  assert.equal(o.seen("areas/plan.md"), "team");
  assert.equal(o.original(), "private");
});

test("a person taken off a note's list is taken off its original's, and nobody else", async () => {
  const both = [person("u2"), person("u3")];
  const o = await converted({ note: { ...HELD, grantees: both }, original: { ...ORIGINAL, base: "private", grantees: both } });
  await o.access("areas/plan.md", { grantees: [person("u3")] });
  assert.deepEqual(o.list(), ["u3"]);
  await o.access("areas/plan.md", { grantees: both }, o.now + 20);
  assert.deepEqual(o.list(), ["u3"], "listed again on the note, not on the original");
});

test("a team note narrowed to one person leaves the original to none who lost it", async () => {
  const o = await converted({ original: { ...ORIGINAL, grantees: [person("u2"), person("u3")] } });
  await o.access("areas/plan.md", { base: "private", grantees: [person("u3")] });
  assert.equal(o.original(), `@#${COPY}`);
  assert.deepEqual(o.list(), ["u3"]);
});

test("an original opened on purpose stays open until its note is lost again", async () => {
  const o = await converted();
  await o.access("areas/plan.md", { base: "private" });
  await o.access(AT, { base: "team" }, o.now + 20);
  assert.equal(o.original(), "team");
  await o.access("areas", { grantees: [person("u2")] }, o.now + 30);
  assert.equal(o.original(), "team");
  await o.access("areas/plan.md", { base: "team" }, o.now + 40);
  await o.access("areas/plan.md", { base: "private" }, o.now + 50);
  assert.equal(o.original(), "private");
});

test("a page already narrower than its original when they are tied closes it", async () => {
  const o = await converted({ note: HELD });
  assert.equal(o.original(), "private");
});

test("a push that takes the note from the team takes its original with it", async () => {
  const o = await converted();
  const answer = await o.push(o.now + 1000, { rows: [OPEN, ARCHIVE, HELD, ORIGINAL], at: o.now + 1000 });
  assert.equal(o.original(), "private");
  assert.equal(answer.access.asks, true, "a flush is owed");
  assert.equal(o.queued().length, 1);
});

test("a push that would open a closed original again does not", async () => {
  const o = await converted();
  await o.access("areas/plan.md", { base: "private" });
  await o.taken();
  await o.push(o.now + 60_000, { rows: [OPEN, ARCHIVE, HELD, ORIGINAL], at: o.now + 60_000 });
  assert.equal(o.original(), "private");
});

test("a passphrase put on a note takes its original with it, and taken off leaves it", async () => {
  const o = await converted();
  const sealed = await sealedText("passphrase");
  const put = (content, at) => o.store.pageCopies.noted(o.store, `notes/${NOTE}.md`, { changed: true, bytes: new TextEncoder().encode(content) }, at);
  assert.equal(put("# Plan\n", o.now + 10), false);
  assert.equal(put(sealed, o.now + 20), true);
  assert.equal(o.original(), "private");
  put("# Plan\n", o.now + 30);
  assert.equal(o.original(), "private");
  assert.equal(passphraseOnly(await sealedText("workspace")), false, "the same people read a note only the workspace's key seals");
});

test("an original that cannot be closed is said to be open, by name, and closed when it can be", async () => {
  const o = await converted();
  // The rules differ from what this object renders, so it may not decide access: the control plane does.
  const differs = (rules) => ({ ...rules, notes: [...rules.notes, { path: "areas/other.md", visibility: "private" }] });
  await o.push(o.now + 1000, { rows: [OPEN, ARCHIVE, HELD, ORIGINAL], edit: differs, at: o.now + 1000 });
  assert.equal(o.original(), "team");
  const said = await o.write("ws.write.originals", {}, o.now + 1001);
  assert.equal(said.originals, 1);
  assert.deepEqual(said.paths, [AT]);
  await o.push(o.now + 2000, { rows: [OPEN, ARCHIVE, HELD, ORIGINAL], at: o.now + 2000 });
  assert.equal(o.original(), "private");
  const after = await o.write("ws.write.originals", {}, o.now + 2001);
  assert.equal(after.originals, undefined);
  assert.deepEqual(after.paths, []);
});

test("nobody but an owner ties an original, and none is tied where access is not decided here", async () => {
  const o = await converted({ tied: false });
  await assert.rejects(o.write("ws.write.pageCopy", { note: "areas/plan.md", copy: AT, actor: { role: "editor" } }, o.now), /FORBIDDEN/);
  await o.push(o.now + 1000, { rows: o.rows, edit: (rules) => ({ ...rules, notes: [] }), at: o.now + 1000 });
  await assert.rejects(o.tie(), /NOT_READY/);
});

/** A note's words sealed to a passphrase, or to the workspace's own key. */
function sealedText(kind) {
  if (kind === "workspace") return encryptNote("# Plan\n", { workspaceId: WS, workspaceKey: toBase64(new Uint8Array(32).fill(3)), keyId: "k1" });
  const kdf = { id: "argon2id", v: 19, m: 65536, t: 3, p: 1, salt: toBase64Url(new Uint8Array(16).fill(1)) };
  return encryptNoteForPassphrase("# Plan\n", { workspaceId: WS, kek: new Uint8Array(32).fill(2), kdf });
}
