/**
 * The app's archive (`POST /files/move` with `{from, archive: true}`, `src/live/fileOpsRoute.js`) and a change queued
 * offline, sent with the version the app read, through the gateway's front door against a workspace object.
 *
 * 2026-12-30 (Dev2): archiving a new note said "That file does not exist.", because the app's archive asked the control
 * plane, whose stopped copy of the tree had never heard of the note.
 *
 * Sabotage, each run and seen to fail a case here: send the version as it came (`rowVersion`), or read the row's after
 * the history's; answer the row's etag, or the note's read again after the move; judge a merge's record by its files
 * alone; drop `archived` from the record; drop `merge: true`; drop the check before the merge (`moveWrites.js` `archiveTo`); record the archive
 * as a plain move.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { describeEntry, entryFor } from "../../../packages/shared/src/activity.cjs";
import { frontDoorWorld, liveAt, post, skip, SLUG } from "./frontDoorWorld.mjs";

const OWNER = ["context:read", "context:write", "context:private"];
const TEAM = ["context:read", "context:write"];
const id = (n) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const folder = (path, more = {}) => ({ id: `d-${path}`, path, kind: "folder", at: 1, ...more });

/** `notes` are paths; the first is note 1. The Archive is `Old things`, by its job and not its name. */
async function world(t, notes, { folders = [], scopes = OWNER, archive = "team", hasArchive = true, own = {}, held = [] } = {}) {
  const puts = [];
  const told = [];
  t.mock.method(globalThis, "fetch", async (input, init) => {
    if ((init?.method ?? input?.method) !== "PUT") {
      told.push({ url: String(input?.url ?? input), body: String(init?.body ?? "") });
      return new Response(null, { status: 404 });
    }
    puts.push({ url: String(input?.url ?? input), body: await new Response(init?.body ?? input?.body).text() });
    return new Response(null, { status: 200, headers: { etag: '"b1"' } });
  });
  const tops = [folder("open"), ...(hasArchive ? [folder("Old things", { role: "archive" })] : [])];
  const rows = [
    ...tops,
    ...folders.map((entry) => (typeof entry === "string" ? folder(entry) : entry)),
    ...notes.map((path, index) => ({ id: id(index + 1), path, kind: "file", at: 3, storageKey: `notes/${id(index + 1)}.md`, noteId: id(index + 1), etag: `e-${index + 1}` })),
  ];
  const bodies = notes.map((path, index) => [`notes/${id(index + 1)}.md`, `# Note ${index + 1}\n`]);
  const shown = [{ prefix: "open", visibility: "team" }, ...(hasArchive ? [{ prefix: "Old things", visibility: archive }] : []), ...held.map((prefix) => ({ prefix, visibility: "private" }))];
  const mine = Object.entries(own).map(([path, visibility]) => ({ path, visibility }));
  const w = await frontDoorWorld({ rules: { etag: "m.1", accessVersion: 1, folders: shown, notes: mine }, rows, bodies, scopes, clientId: "context_console", backfilled: true });
  w.object.store.access.put({
    version: 1,
    rows: [
      ...shown.map(({ prefix, visibility }) => ({ token: `d-${prefix}`, kind: "folder", path: prefix, base: visibility, grantees: [] })),
      ...mine.map(({ path, visibility }) => ({ token: id(notes.indexOf(path) + 1), kind: "file", path, base: visibility, grantees: [] })),
    ],
    pending: [], accounts: true, sealsChats: false, moving: 0,
  });
  w.object.store.access.mint(1);
  return Object.assign(w, { puts, told });
}

const ask = async (w, path, body) => {
  const response = await post(w, `/@${SLUG}/files/${path}`, body);
  return { status: response.status, body: await response.json() };
};
const archive = (w, from, extra = {}) => ask(w, "move", { from, archive: true, ...extra });
const read = async (w, path) => (await ask(w, "read", { path })).body;
const audited = async (w) => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  return w.puts.filter(({ url }) => url.includes("/.context/audit/")).map(({ body }) => JSON.parse(body));
};
const livePaths = (w) => w.object.store.sql.exec("SELECT path FROM ws_rows WHERE gone = 0 ORDER BY path").toArray().map((row) => row.path);
/** Edits the note, which starts its history, so what the app reads is the history's version and not the row's. */
async function editedNote(w, path) {
  const at = { path, key: `notes/${id(1)}.md`, noteId: id(1) };
  const { markdown, collaboration } = await w.client.collab.read(at);
  const saved = await w.client.collab.replace({ ...at, expectedEtag: (collaboration ?? markdown).etag, text: "# Note 1\n\nMore.\n", record: { at: Date.now() } });
  assert.equal(saved.served, true, JSON.stringify(saved));
  const { etag } = await read(w, path);
  assert.match(etag, /^c2\./);
  return etag;
}

test("a new note is archived in the object, under the folder doing the Archive's job, and recorded as archived", { skip }, async (t) => {
  const w = await world(t, ["open/new.md"]);
  const answer = await archive(w, "open/new.md");
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.equal(answer.body.to, "Old things/open/new.md");
  assert.equal(liveAt(w, "open/new.md"), null);
  assert.notEqual(liveAt(w, answer.body.to), null);
  const record = (await audited(w)).find((entry) => entry.action === "archive_note");
  assert.deepEqual(record?.paths, ["open/new.md", "Old things/open/new.md"]);
  assert.equal(record.actor_user_id, "uAlice");
  assert.equal(record.details.team_visible, true);
});

test("a private note is never recorded for the team when it is archived", { skip }, async (t) => {
  const w = await world(t, ["open/Layoffs.md"], { own: { "open/Layoffs.md": "private" } });
  assert.equal((await archive(w, "open/Layoffs.md")).status, 200);
  const records = await audited(w);
  assert.ok(records.length > 0);
  for (const record of records) assert.notEqual(record.details.team_visible, true, record.action);
});

test("a taken name arrives numbered", { skip }, async (t) => {
  const w = await world(t, ["open/new.md", "Old things/open/new.md"], { folders: ["Old things/open"] });
  assert.equal((await archive(w, "open/new.md")).body.to, "Old things/open/new (2).md");
});

test("a folder is archived whole", { skip }, async (t) => {
  const w = await world(t, ["open/launch/plan.md"], { folders: ["open/launch"] });
  const answer = await archive(w, "open/launch");
  assert.equal(answer.body.to, "Old things/open/launch", JSON.stringify(answer));
  assert.notEqual(liveAt(w, "Old things/open/launch/plan.md"), null);
  const record = (await audited(w)).find((entry) => entry.action === "move_folder");
  assert.equal(describeEntry(entryFor(record)).includes("archived `Old things/open/launch`"), true, describeEntry(entryFor(record)));
});

test("an empty private folder inside a merge is never named to the team", { skip }, async (t) => {
  const w = await world(t, ["open/launch/plan.md", "Old things/open/launch/plan.md"], {
    folders: ["open/launch", "open/launch/Layoffs", "Old things/open", "Old things/open/launch"], held: ["open/launch/Layoffs"],
  });
  assert.equal((await archive(w, "open/launch")).body.to, "Old things/open/launch");
  const records = await audited(w);
  assert.ok(records.some((record) => record.paths.includes("open/launch/Layoffs")));
  for (const record of records) assert.equal(record.details.team_visible, false, record.action);
});

test("a folder whose place in Archive is taken joins the one there, a taken note numbered", { skip }, async (t) => {
  const w = await world(t, ["open/launch/plan.md", "open/launch/art/logo.md", "open/launch/new/a.md", "Old things/open/launch/plan.md", "Old things/open/launch/art/old.md"], {
    folders: ["open/launch", "open/launch/art", "open/launch/new", "Old things/open", "Old things/open/launch", "Old things/open/launch/art"],
  });
  const answer = await archive(w, "open/launch");
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.equal(answer.body.to, "Old things/open/launch");
  assert.deepEqual(livePaths(w).filter((path) => path.includes("launch")), [
    "Old things/open/launch",
    "Old things/open/launch/art",
    "Old things/open/launch/art/logo.md",
    "Old things/open/launch/art/old.md",
    "Old things/open/launch/new",
    "Old things/open/launch/new/a.md",
    "Old things/open/launch/plan (2).md",
    "Old things/open/launch/plan.md",
  ]);
  const record = (await audited(w)).find((entry) => entry.action === "move_notes");
  assert.equal(record?.paths.length, 6, "each move made, old and new");
  // Old links are followed by what each move moved: a note by its own address, a folder with all it holds.
  const { forwarding } = w.told.filter(({ body }) => body.includes('"forwarding":[')).map(({ body }) => JSON.parse(body))[0];
  assert.deepEqual(Object.fromEntries(forwarding.map((entry) => [entry.from, entry.kind])), {
    "open/launch/art/logo.md": "note", "open/launch/new": "folder", "open/launch/plan.md": "note",
  });
  assert.equal(describeEntry(entryFor(record)).includes("archived `Old things/open/launch`"), true, describeEntry(entryFor(record)));
});

test("a folder doing a job never empties into its twin in Archive", { skip }, async (t) => {
  const w = await world(t, ["open/projects/a.md"], { folders: [folder("open/projects", { role: "projects" }), "Old things/open", "Old things/open/projects"] });
  assert.deepEqual(await archive(w, "open/projects"), { status: 409, body: { error: "protected" } });
  assert.notEqual(liveAt(w, "open/projects/a.md"), null);
});

test("each refusal says which it is", { skip }, async (t) => {
  const none = await world(t, ["open/new.md"], { hasArchive: false });
  assert.deepEqual(await archive(none, "open/new.md"), { status: 409, body: { error: "no_archive" } });
  const there = await world(t, ["Old things/new.md"]);
  assert.deepEqual(await archive(there, "Old things/new.md"), { status: 409, body: { error: "archived" } });
  assert.equal((await archive(there, "open/absent.md")).status, 404);
  assert.equal((await archive(there, "open/absent.md", { to: "open/b.md" })).status, 400);
  assert.equal((await ask(there, "move", { from: "open/absent.md", archive: false })).status, 400);
});

test("a teammate cannot archive into an Archive that is not shared, nor learn of a private note", { skip }, async (t) => {
  const w = await world(t, ["open/new.md", "open/secret.md"], { scopes: TEAM, archive: "private", own: { "open/secret.md": "private" } });
  assert.notEqual((await archive(w, "open/new.md")).status, 200);
  assert.deepEqual(await archive(w, "open/secret.md"), { status: 404, body: { error: "not_found" } });
  assert.notEqual(liveAt(w, "open/new.md"), null);
});

for (const [what, send] of [
  ["rename", (w, expectedEtag) => ask(w, "move", { from: "open/new.md", to: "open/named.md", expectedEtag })],
  ["archive", (w, expectedEtag) => archive(w, "open/new.md", { expectedEtag })],
  ["delete", (w, expectedEtag) => ask(w, "trash", { path: "open/new.md", expectedEtag })],
]) {
  test(`a ${what} queued offline for an edited note lands with the version the app read, and is refused once it changed`, { skip }, async (t) => {
    const w = await world(t, ["open/new.md"]);
    const etag = await editedNote(w, "open/new.md");
    const stale = await send(w, "c2.stale");
    assert.equal(stale.status, 409, JSON.stringify(stale.body));
    assert.equal(stale.body.error, "changed");
    const answer = await send(w, etag);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    if (what === "delete") return;
    // The next change queued for it, or save made on it, is sent against this answer.
    assert.equal(answer.body.etag, etag);
    assert.equal((await read(w, answer.body.to)).etag, etag, "and a read gives the same version");
  });
}

/** Lands somebody else's save right after the object's first answer to `op`. */
function meanwhile(w, op, path) {
  const served = w.object.fetch;
  let landed = false;
  w.object.fetch = async (request) => {
    const asked = JSON.parse(decodeURIComponent(request.headers.get("x-tex-call") ?? "{}")).op;
    const answer = await served(request);
    if (!landed && asked === op) {
      landed = true;
      const at = { path, key: `notes/${id(1)}.md`, noteId: id(1) };
      const { collaboration } = await w.client.collab.read(at);
      const saved = await w.client.collab.replace({ ...at, expectedEtag: collaboration.etag, text: "# Note 1\n\nMore.\n\nTheirs.\n", record: { at: Date.now() } });
      assert.equal(saved.served, true, JSON.stringify(saved));
    }
    return answer;
  };
  return () => landed;
}

test("words saved right behind a queued rename are not claimed as read", { skip }, async (t) => {
  const w = await world(t, ["open/new.md"]);
  const etag = await editedNote(w, "open/new.md");
  const landed = meanwhile(w, "ws.write.move", "open/named.md");
  const answer = await ask(w, "move", { from: "open/new.md", to: "open/named.md", expectedEtag: etag });
  assert.equal(answer.status, 200);
  assert.equal(landed(), true);
  assert.equal(answer.body.etag, etag, "the version the app has, so its next save meets theirs");
  assert.notEqual((await read(w, "open/named.md")).etag, etag);
});

test("a save landing while a queued delete is checked refuses the delete, wherever it lands", { skip }, async (t) => {
  // Counted from a run with nobody else: one world for each call the request makes of the object before the trash.
  const counted = await world(t, ["open/new.md"]);
  const version = await editedNote(counted, "open/new.md");
  const from = counted.ns.ops.length;
  assert.equal((await ask(counted, "trash", { path: "open/new.md", expectedEtag: version })).status, 200);
  const calls = counted.ns.ops.slice(from).indexOf("ws.write.trash");
  assert.ok(calls > 2, String(calls));
  for (let nth = 1; nth <= calls; nth += 1) {
    const w = await world(t, ["open/new.md"]);
    const etag = await editedNote(w, "open/new.md");
    const served = w.object.fetch;
    let seen = 0;
    let saving = false;
    w.object.fetch = async (request) => {
      const answer = await served(request);
      if (saving || (seen += 1) !== nth) return answer;
      saving = true;
      const at = { path: "open/new.md", key: `notes/${id(1)}.md`, noteId: id(1) };
      await w.client.collab.replace({ ...at, expectedEtag: etag, text: "# Note 1\n\nTheirs.\n", record: { at: Date.now() } });
      saving = false;
      return answer;
    };
    assert.equal((await ask(w, "trash", { path: "open/new.md", expectedEtag: etag })).status, 409, `after call ${nth}`);
    assert.equal(seen >= nth, true);
  }
});
