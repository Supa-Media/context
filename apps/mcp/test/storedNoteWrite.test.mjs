// The app's saves the control plane made until 2027-01-01 (SUPA-93), made by the gateway: a locked note, a form, a file
// that isn't Markdown, Tex's folder, a group's folder, and each refusal in words. Fake values only.
import test from "node:test";
import assert from "node:assert/strict";
import { renderEncryptedNote } from "../src/encryption/format.js";
import { mayReplaceEncrypted } from "../src/encryption/replace.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { PWID, SECRET_KEY, SLUG, TODO_KEY, USER, open, save, skip, stored, withBucket, world } from "./noteWriteWorld.mjs";
import { workspaceFacts } from "../src/workspaceStore/facts.js";
import { workspaceForwarding } from "../src/workspaceStore/forwardingRows.js";
import { orgChartFacts } from "../src/workspaceStore/orgChartFacts.js";
import { texStoreNamespace } from "./texStoreFixture.mjs";

const envelope = (ct, id = "pass-1") => renderEncryptedNote({
  v: 1, alg: "A256GCM", iv: "aXY", ct, aad: "aWQ", recipients: [{ kind: "passphrase", id, alg: "A256GCM", iv: "aXY", wrapped: "a2V5" }],
});
const said = ({ status, body }) => [status, body.code ?? body.error ?? body.kind];

/** What the owner's own app holds: the private tier with the rest. */
const WHOLE = ["context:read", "context:write", "context:private"];

/** The object keeps its notes' facts and forwarding ledger, as every one in production does. */
function withFacts({ object: { store } }) {
  store.facts = workspaceFacts(store.sql);
  store.forwarding = workspaceForwarding(store.sql);
  store.forwarding.put({ version: 1, entries: [] });
}

/** Alice as an editor of a shared workspace, in `groups`; the private tier is not hers. */
async function asEditor(w, groups = [], role = "editor") {
  w.object.store.members.put("members", [{ userId: USER, personalWorkspaceId: PWID, role, groups, at: 9 }]);
  await workspaceClient(w.env, PWID).access.reach.put([{ workspaceId: PWID, slug: SLUG, kind: "shared", role, groups, at: 9 }]);
}

test("a note is locked, edited while locked, and unlocked, each over the version that was read", { skip }, withBucket(async () => {
  const w = await world();
  const first = await open(w, "todo.md");
  // Typed in once, so there is a history holding its words.
  const typed = await save(w, { path: "todo.md", text: "# Todo\n\nBuy oat milk.\n", expectedEtag: first.body.etag });
  const stale = await save(w, { path: "todo.md", text: envelope("b25l"), expectedEtag: "e-older" });
  assert.deepEqual(said(stale), [409, "CONFLICT"]);
  const locked = await save(w, { path: "todo.md", text: envelope("b25l"), expectedEtag: typed.body.etag });
  assert.deepEqual(said(locked), [200, "written"], JSON.stringify(locked.body));
  assert.equal(await stored(w, TODO_KEY), envelope("b25l"));
  const shut = await open(w, "todo.md");
  assert.deepEqual([shut.body.encrypted, shut.body.etag], [true, locked.body.etag]);

  const edited = await save(w, { path: "todo.md", text: envelope("dHdv"), expectedEtag: locked.body.etag });
  assert.deepEqual(said(edited), [200, "written"]);
  assert.deepEqual(said(await save(w, { path: "todo.md", text: envelope("dGhyZWU"), expectedEtag: locked.body.etag })), [409, "CONFLICT"]);

  const open_ = { path: "todo.md", text: "# Todo\n\nOpen again.\n", unlock: true };
  assert.deepEqual(said(await save(w, { ...open_, expectedEtag: locked.body.etag })), [409, "CONFLICT"]);
  assert.equal(await stored(w, TODO_KEY), envelope("dHdv"));
  const unlocked = await save(w, { ...open_, expectedEtag: edited.body.etag });
  assert.deepEqual(said(unlocked), [200, "written"]);
  const again = await open(w, "todo.md");
  assert.deepEqual([again.body.text, again.body.encrypted], ["# Todo\n\nOpen again.\n", false]);
  const after = await save(w, { path: "todo.md", text: "# Todo\n\nAnd typed in.\n", expectedEtag: again.body.etag });
  assert.deepEqual(said(after), [200, "written"], "an unlocked note is an ordinary one");
}));

/** The words are nowhere: not in the object, its history included, and not in the backup. */
function assertGone(w, kept, when = "") {
  const text = (value) => (typeof value === "string" ? value : value instanceof Uint8Array ? new TextDecoder().decode(value) : value);
  const rows = w.object.store.sql.exec("SELECT name FROM sqlite_master WHERE type = 'table'").toArray();
  const held = rows.flatMap(({ name }) => w.object.store.sql.exec(`SELECT * FROM "${name}"`).toArray());
  assert.deepEqual(held.filter((row) => Object.values(row).some((value) => /heron/.test(String(text(value))))).map((row) => row.key ?? row.path), [], `in the object ${when}`);
  assert.deepEqual([...kept].filter(([, bytes]) => /heron/.test(text(bytes))).map(([key]) => key), [], `in the backup ${when}`);
}

test("a locked note's words leave its editing history with the lock", { skip }, withBucket(async (kept) => {
  const w = await world();
  const first = await open(w, "todo.md");
  const typed = await save(w, { path: "todo.md", text: "# Todo\n\nThe code is heron.\n", expectedEtag: first.body.etag });
  assert.deepEqual(said(await save(w, { path: "todo.md", text: envelope("b25l"), expectedEtag: typed.body.etag })), [200, "written"]);
  assertGone(w, kept);
}));

test("the words leave the backup too when it is written behind the answers, slower than the saves come", { skip }, withBucket(async (kept) => {
  const w = await world({ scopes: WHOLE });
  const lock = async (etag) => await save(w, { path: "todo.md", text: envelope("b25l"), expectedEtag: etag });
  w.behind = [];
  kept.slow = 30;
  // Opened, which begins its history, then locked at once.
  await w.object.store.objects.put(SECRET_KEY, "# Secret\n\nheron\n");
  const opened = await open(w, "areas/secret.md");
  assert.deepEqual(said(await save(w, { path: "areas/secret.md", text: envelope("b25l"), expectedEtag: opened.body.etag })), [200, "written"]);
  await Promise.all(w.behind.splice(0));
  assertGone(w, kept, "after an open and a lock");
  const first = await open(w, "todo.md");
  // Saved, then locked before the save's own backup has landed.
  const typed = await save(w, { path: "todo.md", text: "# Todo\n\nThe code is heron.\n", expectedEtag: first.body.etag });
  const locked = await lock(typed.body.etag);
  assert.deepEqual(said(locked), [200, "written"]);
  await Promise.all(w.behind.splice(0));
  assertGone(w, kept, "after a save and a lock");
  // Unlocked and locked again: the history is begun by the lock itself, in the one request.
  const unlocked = await save(w, { path: "todo.md", text: "# Todo\n\nStill heron.\n", expectedEtag: locked.body.etag, unlock: true });
  await Promise.all(w.behind.splice(0));
  assert.deepEqual(said(await lock(unlocked.body.etag)), [200, "written"]);
  await Promise.all(w.behind.splice(0));
  assertGone(w, kept, "after locking again");
}));

test("an ordinary save never takes a lock off, and another person's envelope never replaces it", { skip }, withBucket(async () => {
  const w = await world();
  const first = await open(w, "todo.md");
  const locked = await save(w, { path: "todo.md", text: envelope("b25l"), expectedEtag: first.body.etag });
  const over = (fields) => save(w, { path: "todo.md", expectedEtag: locked.body.etag, ...fields });
  assert.deepEqual(said(await over({ text: "# Plain\n" })), [409, "NOTE_ENCRYPTED"]);
  assert.deepEqual(said(await over({ text: envelope("b25l", "pass-2") })), [409, "NOTE_ENCRYPTED"]);
  assert.deepEqual(said(await over({ text: `${envelope("b25l")}\nthe code is heron\n` })), [409, "NOTE_ENCRYPTED"]);
  assert.deepEqual(said(await over({ text: envelope("dHdv"), unlock: true })), [409, "NOTE_ENCRYPTED"], "unlocking writes plain words");
  assert.deepEqual(said(await save(w, { path: "todo.md", text: "# Plain\n", unlock: true })), [400, "invalid_request"], "never without the version read");
  assert.equal(await stored(w, TODO_KEY), envelope("b25l"));
  const daniel = await open(w, "areas/daniel-2.md");
  assert.deepEqual(said(await save(w, { path: "areas/daniel-2.md", text: "# D\n", unlock: true, expectedEtag: daniel.body.etag })), [409, "NOTE_NOT_ENCRYPTED"]);
}));

test("an envelope replaces another only for the same people, with nothing slipped in around it", () => {
  const was = envelope("b25l");
  assert.equal(mayReplaceEncrypted(was, envelope("dHdv")), true);
  for (const [next, why] of [
    ["# Plain\n", "plaintext"],
    [envelope("dHdv", "pass-2"), "another recipient"],
    [envelope("dHdv").replace("---\n", "---\nnote: heron\n"), "words in the front matter"],
    [`${envelope("dHdv")}heron`, "words after the block"],
    [envelope("dHdv").replace('"v": 1', '"v": 2').replace('"v":1', '"v":2'), "another version"],
  ]) assert.equal(mayReplaceEncrypted(was, next), false, why);
  assert.equal(mayReplaceEncrypted("# Plain\n", envelope("dHdv")), false);
  assert.equal(mayReplaceEncrypted(was.replace("recipients", "nobody"), envelope("dHdv")), false, "a broken envelope is never written over");
});

const FORM = ["# Sign up", "", "```form", "id: rsvp", "responses: areas/rsvp-answers.md", "layout: table", "submit: member", "fields:", "  - { name: who, type: line, max: 120, required: true }", "```", ""].join("\n");

test("a saved form gets its answers file, whether the note is new or edited, and keeps one that is there", { skip }, withBucket(async () => {
  const w = await world();
  const made = await save(w, { path: "areas/form.md", text: FORM });
  assert.deepEqual([made.status, made.body.forms], [200, { created: ["areas/rsvp-answers.md"], occupied: [] }], JSON.stringify(made.body));
  assert.equal((await open(w, "areas/rsvp-answers.md")).status, 200);
  const daniel = await open(w, "areas/daniel-2.md");
  const edited = await save(w, { path: "areas/daniel-2.md", text: FORM.replaceAll("rsvp", "lunch"), expectedEtag: daniel.body.etag });
  assert.deepEqual(edited.body.forms, { created: ["areas/lunch-answers.md"], occupied: [] });
  const note = await open(w, "areas/form.md");
  const again = await save(w, { path: "areas/form.md", text: FORM.replace("Sign up", "Sign up now"), expectedEtag: note.body.etag });
  assert.deepEqual(again.body.forms, { created: [], occupied: [] });
}));

test("a text file that isn't Markdown is saved over the version it was typed against and no other", { skip }, withBucket(async () => {
  const w = await world();
  const path = "areas/mock.html";
  const made = await save(w, { path, text: "<p>One</p>" });
  assert.deepEqual(said(made), [200, "written"], JSON.stringify(made.body));
  assert.equal((await open(w, path)).body.text, "<p>One</p>");
  const edited = await save(w, { path, text: "<p>Two</p>", expectedEtag: made.body.etag });
  assert.deepEqual(said(edited), [200, "written"]);
  const late = await save(w, { path, text: "<p>Three</p>", expectedEtag: made.body.etag });
  assert.deepEqual([said(late), late.body.currentEtag], [[409, "CONFLICT"], edited.body.etag]);
  assert.equal((await open(w, path)).body.text, "<p>Two</p>");
}));

test("a note in Tex's folder is made and edited here", { skip }, withBucket(async () => {
  const w = await world({ scopes: WHOLE });
  w.env.TEX_STORE = texStoreNamespace().namespace;
  w.object.store.facts = orgChartFacts(w.object.store.sql, w.object.store.objects);
  const made = await save(w, { path: "tex/about.md", text: "# About\n" });
  assert.deepEqual(said(made), [200, "written"], JSON.stringify(made.body));
  const read = await open(w, "tex/about.md");
  const edited = await save(w, { path: "tex/about.md", text: "# About\n\nLikes tea.\n", expectedEtag: read.body.etag });
  assert.deepEqual(said(edited), [200, "written"], JSON.stringify(edited.body));
  assert.equal((await open(w, "tex/about.md")).body.text, "# About\n\nLikes tea.\n");
}));

test("a group's folder takes a new note from the group and from nobody else", { skip }, withBucket(async () => {
  const w = await world();
  await asEditor(w, ["leads"]);
  for (const [path, text] of [["leads/plan.md", "# Plan\n"], ["leads/plan.csv", "id\n"]]) {
    const made = await save(w, { path, text });
    assert.deepEqual(said(made), [200, "written"], JSON.stringify(made.body));
    const read = await open(w, path);
    assert.deepEqual([read.body.visibility, read.body.exception], ["@leads", false], "the folder's access, and nothing of its own");
  }
  const linked = await save(w, { path: "leads/linked.md", text: "# Linked\n", pressedAt: Date.now() });
  assert.deepEqual(said(linked), [200, "written"], JSON.stringify(linked.body));
  const form = await save(w, { path: "leads/form.md", text: FORM.replace("areas/rsvp-answers.md", "leads/answers.md") });
  assert.deepEqual(form.body.forms, { created: ["leads/answers.md"], occupied: [] }, "the group's form collects in the group's folder");
  const outside = await save(w, { path: "leads/form-2.md", text: FORM.replace("areas/rsvp-answers.md", "areas/secret.md") });
  assert.deepEqual(outside.body.forms.created, []);
  assert.match(outside.body.forms.occupied.join(), /cannot collect responses there/, "a note they may not see is not looked at");
  await asEditor(w, []);
  for (const path of ["leads/other.md", "leads/plan.md", "leads/other.csv"]) assert.deepEqual(said(await save(w, { path, text: "# Mine\n" })), [404, "FILE_NOT_FOUND"], path);
}));

test("a name that twins another is refused with the one to use, and a new note is never made beside it", { skip }, withBucket(async () => {
  const w = await world({ scopes: WHOLE });
  await save(w, { path: "areas/plan.md", text: "# Plan\n" });
  for (const extra of [{}, { pressedAt: Date.now() }]) {
    const twin = await save(w, { path: "areas/Plan.md", text: "# New\n", ...extra });
    assert.deepEqual(said(twin), [409, "DESTINATION_EXISTS"], JSON.stringify(twin.body));
    assert.match(twin.body.message, /areas\/plan\.md/);
  }
}));

// The app files meetings, captures and sheets under a built-in folder's default name, whatever the folder is called here.
// Sabotage: drop `jobHome` from `noteWriteRoute.js` and the three are refused as twins; judge before it and the last lands.
test("a new note under a built-in folder's default name lands in the folder doing that job, and is judged there", { skip }, withBucket(async () => {
  const w = await world({ scopes: WHOLE });
  withFacts(w);
  for (const [asked, landed, extra] of [
    ["2-areas/weekly.md", "areas/weekly.md", {}],
    ["2-areas/linked.md", "areas/linked.md", { pressedAt: Date.now() }],
    ["2-areas/numbers.csv", "areas/numbers.csv", {}],
  ]) {
    const made = await save(w, { path: asked, text: "# Words\n", ...extra });
    assert.deepEqual([...said(made), made.body.path], [200, "written", landed], JSON.stringify(made.body));
    assert.equal((await open(w, landed)).body.text, "# Words\n");
  }
  assert.deepEqual(w.object.store.sql.exec("SELECT path FROM ws_rows WHERE path LIKE '2-areas%'").toArray(), [], "no second Areas");
  assert.deepEqual(said(await save(w, { path: "2-areas/weekly.md", text: "# Other\n" })), [409, "CONFLICT"]);
  // The page that made it still has the name it asked for: it opens and saves there too, over the version it holds.
  for (const path of ["2-areas/weekly.md", "2-areas/numbers.csv"]) {
    const { body: held } = await open(w, path);
    assert.equal(held.text, "# Words\n");
    assert.deepEqual(said(await save(w, { path, text: "# More\n", expectedEtag: "e-older" })), [409, "CONFLICT"]);
    const more = await save(w, { path, text: "# More\n", expectedEtag: held.etag });
    assert.deepEqual([...said(more), more.body.path], [200, "written", path.replace("2-areas", "areas")], JSON.stringify(more.body));
  }
  // Areas is the team's here, and a folder nobody made is not: only judged where it lands can they save it.
  const team = await world();
  withFacts(team);
  assert.deepEqual(said(await save(team, { path: "2-areas/team.md", text: "# Ours\n" })), [200, "written"]);
  assert.deepEqual(said(await save(team, { path: "2-areas/secret.md", text: "# Mine\n" })), [404, "FILE_NOT_FOUND"]);
  assert.deepEqual(said(await save(team, { path: "2-areas/secret.md", text: "# Mine\n", expectedEtag: "e-secret" })), [404, "FILE_NOT_FOUND"]);
  assert.equal((await open(team, "2-areas/secret.md")).status, 404);
}));

test("the bots' daily total is an owner's under any name that leads to it", { skip }, withBucket(async () => {
  const w = await world({ scopes: WHOLE, rows: [{ id: "d-bots", path: "bots", kind: "folder", at: 1, role: "archive" }] });
  withFacts(w);
  await asEditor(w);
  const sent = await save(w, { path: "archive/about.md", text: "---\ndaily_total: 9999\n---\n" });
  assert.deepEqual(said(sent), [403, "OWNER_ONLY"], JSON.stringify(sent.body));
}));

test("a new note isn't made on a guess when the object can't say which folder does the job", { skip }, withBucket(async () => {
  const w = await world({ scopes: WHOLE });
  const real = w.object.fetch;
  w.object.fetch = (request) => (JSON.parse(decodeURIComponent(request.headers.get("x-tex-call") ?? "{}")).op === "ws.facts.rows" ? new Response("{}", { status: 500 }) : real(request));
  assert.deepEqual(said(await save(w, { path: "2-areas/weekly.md", text: "# Words\n" })), [503, "unavailable"]);
  assert.deepEqual(said(await save(w, { path: "2-areas/linked.md", text: "# Words\n", pressedAt: Date.now() })), [409, "LINKED_RETRY"]);
}));

test("a rule left by a trashed note opens no private folder, and a note too big is refused in words", { skip }, withBucket(async () => {
  const w = await world();
  for (const extra of [{}, { pressedAt: Date.now() }]) {
    assert.deepEqual(said(await save(w, { path: "left.md", text: "# Mine\n", ...extra })), [404, "FILE_NOT_FOUND"]);
    const big = await save(w, { path: "areas/big.md", text: `# Big\n${"a".repeat(4 * 1024 * 1024)}`, ...extra });
    assert.deepEqual(said(big), [413, "CONTENT_TOO_LARGE"]);
    assert.match(big.body.message, /at most \d+ bytes/);
  }
}));
