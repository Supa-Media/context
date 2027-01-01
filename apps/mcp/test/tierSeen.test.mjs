// A save's `team` lands only while the note reads as the save read it (`src/store/privacyAuthority.js` `sawTeam`,
// `src/workspaceStore/accessWrite.js` `saw`). Each save is the whole tool, over the object's own access write. Every name
// and id is made up.
import { test } from "node:test";
import assert from "node:assert/strict";

import { createPrivacyMethods } from "../src/controlPlane/privacy.js";
import { createSession } from "../../../packages/meetings/src/session.js";
import { AUDIT_PREFIX } from "../../../packages/shared/src/storageLayout.cjs";
import { effectiveVisibility, PrivacyOverrides } from "../src/privacy/engine.js";
import { objectFirstSetAccess } from "../src/store/objectAccess.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { handleMeetings } from "../src/meetings/ingest.js";
import { publishMeetingNote } from "../src/meetings/notes.js";
import { writeSession } from "../src/meetings/state.js";
import { toolWriteNote } from "../src/tools/notes/write.js";
import { toolWriteNotePart } from "../src/tools/notes/writePart.js";
import { toolSetFolderVisibility } from "../src/tools/visibility.js";
import { workspaceAccess } from "../src/workspaceStore/accessRows.js";
import { keepRules, writeAccess } from "../src/workspaceStore/accessWrite.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

const FOLDER = "0190aaaa-0000-7000-8000-0000000000f0";
const PLAN = "0190aaaa-0000-7000-8000-00000000000a";
const OTHER = "0190aaaa-0000-7000-8000-00000000000b";
const PATH = "projects/plan.md";
const OWNER = { role: "owner", userId: "user-owner" };
const ADA = { kind: "user", id: "ada", role: "view" };

function object({ folder, base, grantees }) {
  const { sql } = durableSqlite();
  const rows = workspaceRows(sql);
  const access = workspaceAccess(sql);
  rows.put([
    { id: "row-folder", noteId: FOLDER, path: "projects", kind: "folder", at: 1 },
    { id: "row-plan", noteId: PLAN, path: PATH, kind: "file", at: 1 },
    { id: "row-other", noteId: OTHER, path: "projects/other.md", kind: "file", at: 1 },
  ]);
  const set = [
    { token: FOLDER, kind: "folder", path: "projects", base: folder, grantees: [] },
    ...(base === null && grantees.length === 0 ? [] : [{ token: PLAN, kind: "file", path: PATH, base, grantees }]),
  ];
  access.put({ version: 5, rows: set, pending: [], accounts: false, sealsChats: false, moving: 0 });
  access.recordParity({ version: 5, audiences: { member: { equal: true }, guest: { equal: true } } }, 1);
  let now = 10;
  const ctx = () => ({ rows, access, now: (now += 1) });
  keepRules(ctx(), 5);
  const write = (body) => writeAccess(ctx(), { workspaceKind: "shared", ...body }).answer;
  return {
    rows,
    write,
    owner: (body) => assert.equal(write({ actor: OWNER, ...body }).ok, true),
    list: () => (access.set().rows.find((row) => row.token === PLAN)?.grantees ?? []).map((grantee) => grantee.id),
    reads: () => {
      const { folders, notes } = rows.rules("member");
      const overrides = new PrivacyOverrides();
      for (const note of notes) overrides.set(note.path, note.visibility);
      return effectiveVisibility(PATH, folders.map((rule) => ({ prefix: rule.prefix, vis: rule.visibility })), overrides);
    },
  };
}

/** What was recorded of the note's changes: each entry's action, tier and etag. */
async function recorded(memory) {
  const entries = [];
  for (const { key } of (await memory.list({ prefix: AUDIT_PREFIX })).objects) entries.push(JSON.parse(await (await memory.get(key)).text()));
  return entries.map(({ action, paths, details }) => ({ action, paths, visibility: details.visibility, team: details.team_visible, etag: details.etag }));
}

/** `call`, given the store an editor (or owner) saves through, with `between` run once the note's bytes are in. */
async function through(at, between, role, call) {
  const memory = createMemoryStore();
  await memory.put(PATH, "# Plan\n");
  const etag = (await memory.get(PATH)).etag;
  const served = withServedTree(memory);
  const put = served.put.bind(served);
  served.put = async (key, ...rest) => {
    const answer = await put(key, ...rest);
    if (key === PATH) between();
    return answer;
  };
  const held = structuredClone(at.rows.rules("member"));
  const setAccess = objectFirstSetAccess(async () => assert.fail("the object decides"), {
    client: { write: { access: async (body) => at.write(body) } }, home: "object", role, userId: `user-${role}`, canWrite: true, workspaceId: "ws", workspaceKind: "shared",
  });
  const store = withPrivacyAuthority(served, { rules: held, setAccess });
  const overrides = new PrivacyOverrides();
  for (const note of held.notes) overrides.set(note.path, note.visibility);
  const rules = held.folders.map((rule) => ({ prefix: rule.prefix, vis: rule.visibility }));
  const answer = await call({ store, rules, overrides, etag });
  return { answer, text: answer.content?.[0]?.text, refused: answer.isError === true, etag: (await memory.get(PATH)).etag, stored: await (await memory.get(PATH)).text(), recorded: await recorded(memory) };
}

const save = (at, between, role = "editor") =>
  through(at, between, role, ({ store, rules, overrides, etag }) => toolWriteNote(store, "private", rules, overrides, { path: PATH, content: "# Plan\n\nedited\n", expected_etag: etag, visibility: "team" }));

const CASES = [
  ["a team folder, nobody named", { folder: "team", base: null, grantees: [] }],
  ["a team folder, somebody named", { folder: "team", base: "team", grantees: [ADA] }],
  ["a private folder, nobody named", { folder: "private", base: "team", grantees: [] }],
  ["a private folder, somebody named", { folder: "private", base: "team", grantees: [ADA] }],
];

for (const role of ["editor", "owner"]) {
  for (const [label, start] of CASES) {
    test(`the note's own setting stands: ${label}, ${role}`, async () => {
      const at = object(start);
      assert.equal(at.reads(), "team");
      const list = at.list();
      const saved = await save(at, () => at.owner({ path: PATH, base: "private", tier: "private" }), role);
      assert.notEqual(at.reads(), "team");
      assert.deepEqual(at.list(), list);
      assert.equal(saved.refused, true);
      assert.match(saved.text, /^saved: projects\/plan\.md .*visibility was not changed/);
      assert.match(saved.stored, /edited/);
      assert.deepEqual(saved.recorded, [{ action: "update_note", paths: [PATH], visibility: "private", team: false, etag: saved.etag }]);
    });
  }

  test(`the folder's setting stands, ${role}`, async () => {
    const at = object({ folder: "team", base: null, grantees: [] });
    await save(at, () => at.owner({ path: "projects", base: "private", tier: "private", kind: "folder" }), role);
    assert.equal(at.reads(), "private");
  });
}

test("a workspace that does not answer once the text is stored: the save is said and recorded, its visibility not", async () => {
  const at = object({ folder: "private", base: "team", grantees: [] });
  const saved = await save(at, () => {
    at.write = () => ({ ok: false, code: "NOT_READY" });
  });
  assert.equal(saved.refused, true);
  assert.match(saved.text, /^saved: projects\/plan\.md .*visibility could not be confirmed: the workspace did not answer/);
  assert.match(saved.stored, /edited/);
  assert.equal(saved.recorded.length, 1);
});

test("another note's setting changes nothing for this one", async () => {
  for (const [, start] of CASES) {
    const at = object(start);
    // An editor's `inherit` is refused whatever else happens (`accessWrite.js`), so a team folder's note is the owner's to save so.
    const saved = await save(at, () => at.owner({ path: "projects/other.md", base: "private", tier: "private" }), start.folder === "team" ? "owner" : "editor");
    assert.equal(saved.refused, false, saved.text);
    assert.equal(at.reads(), "team");
    assert.deepEqual(saved.recorded.map(({ visibility, team }) => [visibility, team]), [["team", true]]);
  }
});

const setPrivate = (at) => () => at.owner({ path: PATH, base: "private", tier: "private" });

test("part of a note saved asking for team", async () => {
  const at = object({ folder: "private", base: "team", grantees: [ADA] });
  const saved = await through(at, setPrivate(at), "editor", ({ store, rules, overrides }) =>
    toolWriteNotePart(store, "private", rules, overrides, { path: PATH, edits: [{ old: "Plan", new: "Plan again" }], visibility: "team" }));
  assert.notEqual(at.reads(), "team");
  assert.equal(saved.refused, true);
  assert.match(saved.stored, /Plan again/);
  assert.deepEqual(saved.recorded.map(({ visibility, team }) => [visibility, team]), [["private", false]]);
});

test("a folder set to team with the version it was read at", async () => {
  const at = object({ folder: "team", base: null, grantees: [] });
  const calls = [];
  const store = withPrivacyAuthority(withServedTree(createMemoryStore()), {
    rules: structuredClone(at.rows.rules("member")),
    setAccess: async (change) => {
      calls.push(change);
      if (calls.length === 1) at.owner({ path: "projects/sub", base: "private", tier: "private", kind: "folder" });
      return at.write({ ...change, actor: OWNER });
    },
  });
  const read = (await store.get("privacy.md")).etag;
  const answer = await toolSetFolderVisibility(store, "private", { path: "projects/sub", visibility: "team", expected_privacy_etag: read, confirm_team_publish: true });
  assert.deepEqual([calls[0]?.kind, calls[0]?.saw], ["folder", "team"], answer.content[0].text);
  assert.equal(answer.isError, true);
  assert.equal(at.write({ path: "projects/sub", base: "inherit", tier: "team", saw: "team", kind: "folder", actor: OWNER }).code, "CONFLICT", "it reads as the owner set it");
});

for (const role of ["editor", "owner"]) {
  test(`a meeting's note written again is stored and recorded, and its session is complete, ${role}`, async () => {
    const at = object({ folder: "team", base: null, grantees: [] });
    const id = `mtg_${"a".repeat(20)}`;
    const saved = await through(at, setPrivate(at), role, async ({ store }) => {
      await writeSession(store, { ...createSession({ id, title: "Plan", startedAt: "2026-01-05T13:00:00.000Z", notes: "words said" }), notePath: PATH, scope: "team" });
      const finalize = async () => {
        const response = await handleMeetings(new Request("https://x.test/", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }), `/meetings/sessions/${id}/finalize`, store, { scope: "team" }, { publishNote: publishMeetingNote });
        return { status: response.status, body: await response.json() };
      };
      return { first: await finalize(), again: await finalize() };
    });
    assert.deepEqual([saved.answer.first.status, saved.answer.again.status], [200, 200], JSON.stringify(saved.answer));
    assert.equal(saved.answer.again.body.state, "complete");
    assert.notEqual(at.reads(), "team");
    assert.match(saved.stored, /words said/);
    assert.deepEqual(saved.recorded.filter(({ action }) => action === "meeting_note"), [{ action: "meeting_note", paths: [PATH], visibility: "private", team: false, etag: saved.etag }]);
  });
}

test("only a write of team says what was seen", async () => {
  const at = object({ folder: "team", base: "team", grantees: [] });
  const calls = [];
  const store = withPrivacyAuthority({}, { rules: at.rows.rules("member"), setAccess: async (change) => (calls.push(change), { ok: true, version: 9 }) });
  for (const tier of ["team", "private", "inherit"]) await store.rowAccess.setTier(PATH, tier);
  assert.deepEqual(calls.map((change) => change.saw), ["team", undefined, undefined]);
});

test("a note read as private is opened when the person asks for it", () => {
  const at = object({ folder: "private", base: null, grantees: [] });
  const calls = [];
  const store = withPrivacyAuthority({}, { rules: at.rows.rules("member"), setAccess: async (change) => (calls.push(change), at.write({ ...change, actor: OWNER })) });
  return store.rowAccess.setTier(PATH, "team").then((answer) => {
    assert.equal(answer.ok, true);
    assert.equal("saw" in calls[0], false);
    assert.equal(at.reads(), "team");
  });
});

test("a path with no row yet is judged by what waits for it", () => {
  const at = object({ folder: "team", base: null, grantees: [] });
  const path = "projects/new.md";
  at.owner({ path, base: "private", kind: "file" });
  const editor = { role: "editor", userId: "user-editor" };
  assert.equal(at.write({ path, base: "inherit", tier: "team", saw: "team", actor: editor }).code, "CONFLICT");
  at.owner({ path, base: "inherit", kind: "file" });
  assert.equal(at.write({ path, base: "inherit", tier: "team", saw: "team", actor: editor }).ok, true);
  assert.throws(() => at.write({ path, base: "team", saw: "private", actor: editor }));
});

test("the control plane is sent what the caller saw", async () => {
  const sent = [];
  const authority = createPrivacyMethods({ post: async (_route, body) => (sent.push(body), { ok: true, version: 2 }) }).privacyAuthority({ accessToken: "token" }, "ws", {});
  await authority.setAccess({ path: PATH, base: "team", tier: "team", saw: "team" });
  await authority.setAccess({ path: PATH, base: "team", tier: "team" });
  assert.deepEqual(sent.map((body) => body.saw), ["team", undefined]);
});
