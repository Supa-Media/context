// Existing agent mail archived and started fresh, open threads carried over (`src/mail/archive.js`,
// `src/tools/mailArchive.js`; `projects/mail-threading/appendix.md` §4). Synthetic mail only.
//
// Sabotage record (applied, run, named test observed failing, reverted; 2026-12-05):
//  1. `planArchive` keeping every thread (`thread.state !== "closed"` → `true`)
//     → "the live note keeps only the open threads, each as written" fails.
//  2. The id check in `planArchive` dropped (`was === undefined` → `false` and SAME without "id")
//     → "a note whose threads would read differently is left as it is and named" fails.
//  3. The owner check in `toolMailArchive` dropped (`ownerOf` → `true`)
//     → "only an owner at the private tier may archive mail" fails.
//  4. Both archive guards dropped from `mailFoldersOf` (the SQL `substr(path, 1, 8) != 'archive/'` and `!isArchivedPath`)
//     → "archived mail is no mail folder: the every-folder read, the area view and the Mail page skip it" fails.
//  5. The older-newest early return in `botMail.js` `check` removed
//     → "a save that takes old lines out tells nobody, and archived mail wakes nobody" fails.
//
// One call fits one request (2026-12-05: a run of 10 on a workspace of about 400 mail notes ended in Cloudflare's
// 1102 after 2 notes). Measured on the gateway with a workspace object in one process (`searchBench` objects, editing
// history on, 400 synthetic mail notes, 6.9 MB, 14,697 closed threads): about 55 to 90 ms of CPU per archived note,
// growing with its size, and the old listing of every thread of every note was 6.2 MB of JSON, about 40 MB of heap,
// held for the whole run. Sabotage record for the budget (applied, run, named test observed failing, reverted):
//  6. The size check dropped from the run loop → "a run over many notes stops at its share of mail …",
//     "a run stops at its time and at its limit …" and "repeated runs finish every note …" fail.
//  7. The time check dropped → "a run stops at its time and at its limit, and always archives one note" fails.
//  8. Every listed note kept as to do (no `closed > 0` filter) → "notes already archived are passed over without
//     reading them or their archive copies" and four more fail.
//  9. The listing asked without `counts` → the size, time, repeated-runs and passed-over tests fail.
// 10. The per-note catch rethrowing → "a save that fails outright ends the run …" fails.
// 11. The open asks after a run counted without the notes it wrote → "repeated runs finish every note …" fails.
// 12. A note the reader may not open listed with its size → "the object lists a note by its counts and size …" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import mail from "../../../packages/shared/src/mail.cjs";
import mailThreads from "../../../packages/shared/src/texShared/mailThreads.cjs";
import { archiveCovered, archiveRootFor, isArchivedPath, planArchive, threadCounts } from "../src/mail/archive.js";
import { BYTE_BUDGET, DEFAULT_LIMIT, MEMORY_BUDGET, NOTE_KEPT_BYTES, NOTE_PEAK_FACTOR, TIME_BUDGET_MS, memoryEstimate, toolMailArchive } from "../src/tools/mailArchive.js";
import { parseSkips, skipsPathOf } from "../src/mail/archiveSkips.js";
import { toolMailNote } from "../src/tools/notes/mail.js";
import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { MAIL_OPS } from "../src/workspaceStore/mailOps.js";
import { mailFoldersOf, threadsUnder } from "../src/workspaceStore/mailThreadsOp.js";
import { workspaceMailIndex } from "../src/workspaceStore/mailIndex.js";
import { areaOfMailNote, botMailWatch, helperOfNote } from "../src/workspaceStore/botMail.js";
import { durableSqlite } from "./durableSqlite.mjs";

const { joinedNames, newFor, parseMail } = mail;
const { threadsOf } = mailThreads;

const NOW = Date.parse("2026-12-04T12:00:00.000Z");
const PATH = "areas/devops/mail/billy.md";
const ROOT = "archive/mail-2026-12/";
const ARCHIVE = `${ROOT}${PATH}`;
const MAIL = (lines) => `---\nkind: mail\n---\n# Mail with Billy\n\nOur notes above the mail stay.\n\n\`\`\`mail\n${lines.join("\n")}\n\`\`\`\n`;

const LINES = [
  "- 2026-11-20T09:00:00.000Z workhorse (Claude) joined",
  "- 2026-11-20T09:01:00.000Z billy (Grok · @shyoh) joined",
  // An untitled ask from before threads, quiet for days: closed as archived by reading.
  "- 2026-11-25T10:00:00.000Z billy (Grok · @shyoh) to workhorse [ask]: Old untitled ask from before threads",
  // Answered more than a day ago: closed by itself.
  "- 2026-12-02T16:00:00.000Z billy (Grok · @shyoh) to workhorse [ask]: [topic: Old answered] Did the deploy land?",
  "- 2026-12-02T17:00:00.000Z workhorse (Claude) to billy [re 2026-12-02T16:00:00.000Z]: It did.",
  // Closed by a close line.
  "- 2026-12-03T18:00:00.000Z billy (Grok · @shyoh) to workhorse [ask]: [topic: Closed one] Rotate the logs",
  "- 2026-12-03T19:00:00.000Z billy (Grok · @shyoh) to everyone [close] [re 2026-12-03T18:00:00.000Z]: done here",
  // Answered within the day: still in the open view.
  "- 2026-12-04T08:00:00.000Z billy (Grok · @shyoh) to workhorse [ask]: [topic: Answered today] Is staging green?",
  "- 2026-12-04T09:00:00.000Z workhorse (Claude) to billy [re 2026-12-04T08:00:00.000Z]: Green.",
  // An open ask with a due date and an until link, two lines long, acked: waiting.
  "- 2026-12-04T10:00:00.000Z billy (Grok · @shyoh) to workhorse [ask] [used 2%]: [topic: Ship memory] Due Friday, until [[projects/x/task.md]].",
  "    Second line of the ask.",
  "- 2026-12-04T10:30:00.000Z workhorse (Claude) to billy [ack] [re 2026-12-04T10:00:00.000Z]: noted",
  // A note to everyone: open, nobody owes a reply.
  "- 2026-12-04T11:00:00.000Z billy (Grok · @shyoh) to everyone: [topic: Launch Monday] We launch Monday.",
  // An untitled ask after launch, from a person: waiting, carried with a topic of its own words.
  "- 2026-12-04T11:30:00.000Z @seyi to workhorse: Can you look at the logs?",
];
const TEXT = MAIL(LINES);

test("the live note keeps only the open threads, each as written, and the open asks count the same", () => {
  const before = threadsOf(parseMail(TEXT).events, NOW);
  const plan = planArchive(TEXT, { archivePath: ARCHIVE, now: NOW });
  assert.equal(plan.mismatch, undefined);
  assert.equal(plan.openBefore, 2);
  assert.equal(plan.openAfter, 2);
  assert.equal(plan.closedArchived, 3);
  assert.equal(plan.carried, 4);

  // The note's own words above the mail are untouched, byte for byte.
  const head = TEXT.slice(0, TEXT.indexOf("```mail"));
  assert.equal(plan.text.slice(0, head.length), head);

  const after = threadsOf(parseMail(plan.text).events, NOW);
  assert.deepEqual(after.map((thread) => thread.state), ["answered", "waiting", "open", "waiting"]);
  assert.equal(after.some((thread) => thread.state === "closed"), false);
  for (const thread of after) {
    const was = before.find((each) => each.id === thread.id);
    assert.ok(was, `${thread.id} keeps its id`);
    for (const key of ["at", "from", "to", "state", "waitingOn", "since", "lastAt", "replies", "answeredAt"]) assert.equal(thread[key], was[key], `${thread.id} ${key}`);
  }
  // Topics: kept where there was one, taken from the ask's words where there was none.
  assert.deepEqual(after.map((thread) => thread.topic), ["Answered today", "Ship memory", "Launch Monday", "Can you look at the logs?"]);

  // Every line of a carried thread is as written, its reply and ack included; the closed history is gone from it.
  for (const line of [LINES[8], LINES[11], LINES[0], LINES[1]]) assert.ok(plan.text.includes(`${line}\n`), line);
  assert.ok(plan.text.includes("Due Friday, until [[projects/x/task.md]].\n    Second line of the ask.\n"));
  assert.ok(plan.text.includes("[used 2%]"));
  for (const gone of ["Old untitled ask", "Did the deploy land?", "Rotate the logs", "done here"]) assert.equal(plan.text.includes(gone), false, gone);
  // Each carried opener names where its earlier mail went, with its own time.
  assert.ok(plan.text.includes(`Earlier mail in this note: ${ARCHIVE} (this line at 2026-12-04T10:00:00.000Z).`));
  assert.equal(plan.text.split("Earlier mail in this note:").length - 1, 4);
});

test("a mailbox joined before reads new mail after: joins kept, new lines new for it", () => {
  const plan = planArchive(TEXT, { archivePath: ARCHIVE, now: NOW });
  assert.deepEqual(joinedNames(parseMail(plan.text).events), joinedNames(parseMail(TEXT).events));
  const { changes } = mail.appendMail(plan.text, { at: "2026-12-04T12:30:00.000Z", from: "billy", app: "Grok", to: "workhorse", text: "[topic: After the move] Still there?" });
  const next = changes.reduce((out, change) => out.slice(0, change.from) + change.insert + out.slice(change.to), plan.text);
  const fresh = newFor(parseMail(next).events, "workhorse", "2026-12-04T12:00:00.000Z");
  assert.deepEqual(fresh.map((event) => event.at), ["2026-12-04T12:30:00.000Z"]);
  // Planned again a moment later, the live note has nothing closed: nothing to move.
  assert.equal(planArchive(plan.text, { archivePath: ARCHIVE, now: NOW }).skip, "no closed threads");
});

test("a note whose threads would read differently is left as it is and named", () => {
  // Two openers at one time: the second's id is told apart by order, so carrying it alone would change its id.
  const twin = MAIL([
    "- 2026-12-03T18:00:00.000Z billy to everyone: [topic: First] one",
    "- 2026-12-03T18:00:00.000Z @seyi to workhorse: [topic: Second] two",
    "- 2026-12-03T19:00:00.000Z billy to everyone [close] [re 2026-12-03T18:00:00.000Z]: closed",
  ]);
  const plan = planArchive(twin, { archivePath: ARCHIVE, now: NOW });
  assert.match(plan.mismatch, /another id|differently|open asks/);
});

test("the archive root is the month's, and archived paths are known", () => {
  assert.equal(archiveRootFor(NOW), ROOT);
  assert.equal(isArchivedPath(ARCHIVE), true);
  assert.equal(isArchivedPath(PATH), false);
  assert.equal(archiveCovered(TEXT, `${TEXT}`), true);
  assert.equal(archiveCovered(TEXT, MAIL(LINES.slice(0, 3))), false);
});

/** A context of notes the tool reads and writes through, as `toolReadNote` and `toolWriteNote` would. */
function context(notes, { role = "owner", counts = true, clock = () => NOW } = {}) {
  const held = new Map(Object.entries(notes).map(([path, note]) => [path, { etag: "e0", ...note }]));
  const writes = [];
  const records = [];
  const reads = [];
  const listings = [];
  let sequence = 0;
  // The listing as the object answers it (`threadsUnder`): notes with threads, each by its counts and size when asked
  // (`counts`), else with its threads (an object from before `counts`, which the tool counts itself).
  const listing = (prefixes, options) => {
    listings.push(options);
    const listed = [];
    for (const [path, note] of held) {
      if (isArchivedPath(path) || !(prefixes === null || prefixes.some((prefix) => path.startsWith(prefix)))) continue;
      const threads = threadsOf(parseMail(note.text).events, NOW);
      if (threads.length === 0) continue;
      listed.push(counts && options?.counts === true ? { path, folder: "f", counts: threadCounts(threads), bytes: Buffer.byteLength(note.text) } : { path, folder: "f", threads });
    }
    return { notes: listed, truncated: false };
  };
  // The request's `waitUntil`, as `requestStore.js` lays it on the store and on the bucket's backup writes.
  const deferred = [];
  const store = {
    actor: { role },
    objectMail: { threads: async (prefixes, options) => listing(prefixes, options) },
    defer: (work) => void deferred.push(Promise.resolve(work)),
    backupBehind: { defer: (work) => void deferred.push(Promise.resolve(work)) },
  };
  const deps = {
    now: () => NOW,
    clock,
    read: async (_store, _scope, _rules, _overrides, path) => {
      reads.push(path);
      const note = held.get(path);
      return note === undefined ? { missing: true } : { text: note.text, etag: note.etag, visibility: note.visibility };
    },
    write: async (_store, _scope, _rules, _overrides, args) => {
      writes.push(args);
      const note = held.get(args.path);
      if (note !== undefined && args.expected_etag !== note.etag) return { isError: true, content: [{ type: "text", text: "conflict: changed" }] };
      held.set(args.path, { text: args.content, etag: `e${++sequence}`, visibility: args.visibility ?? note?.visibility ?? "private" });
      return { content: [{ type: "text", text: "written" }] };
    },
    record: async (_store, action, _scope, paths, details) => records.push({ action, paths, details }),
  };
  const run = async (args, scope = "private") => {
    const answer = await toolMailArchive(store, scope, [], new Map(), args, deps);
    const said = answer.content[0].text;
    return { answer, said, json: answer.isError ? null : JSON.parse(said.slice(said.indexOf("\n\n") + 2)) };
  };
  return { held, writes, records, reads, listings, run, store, deps, deferred };
}

test("dry run is the default and writes nothing, with the same counts", async () => {
  const { held, writes, records, run } = context({ [PATH]: { text: TEXT, visibility: "team" } });
  const { json, said } = await run({});
  assert.equal(json.dryRun, true);
  assert.deepEqual(json.totals, { notes: 1, openBefore: 2, openAfter: 2, closedArchived: 3, skipped: 0 });
  assert.deepEqual(json.notes[0], { path: PATH, archivePath: ARCHIVE, openBefore: 2, openAfter: 2, closedArchived: 3, wouldArchive: true });
  assert.equal(writes.length, 0);
  assert.equal(records.length, 0);
  assert.equal(held.get(PATH).text, TEXT);
  assert.match(said, /^Dry run, nothing written/);
});

test("a run archives the whole note byte for byte at its own visibility, then rewrites the live note; a second run changes nothing", async () => {
  const { held, writes, records, run } = context({ [PATH]: { text: TEXT, visibility: "team" } });
  const { json } = await run({ dry_run: false });
  assert.deepEqual(json.totals, { notes: 1, openBefore: 2, openAfter: 2, closedArchived: 3, skipped: 0 });
  assert.equal(held.get(ARCHIVE).text, TEXT, "the archive copy is the note as it was, byte for byte");
  assert.equal(held.get(ARCHIVE).visibility, "team");
  // The archive is written first, and the live note only after, against the version read.
  assert.deepEqual(writes.map((write) => write.path), [ARCHIVE, PATH]);
  assert.equal(writes[0].confirm_team_publish, true);
  assert.equal(writes[1].expected_etag, "e0");
  assert.equal(held.get(PATH).text, planArchive(TEXT, { archivePath: ARCHIVE, now: NOW }).text);
  // One activity entry: counts only, no path and no words.
  assert.equal(records.length, 1);
  assert.deepEqual(records[0], { action: "mail_archive", paths: [], details: { notes: 1, open_before: 2, open_after: 2, closed_archived: 3, skipped: 0, left: 0, team_visible: false } });

  const again = await run({ dry_run: false });
  assert.equal(again.json.totals.notes, 0);
  // Done: nothing closed is left in it, so it is passed over unread.
  assert.deepEqual(again.json.notes, []);
  assert.equal(again.json.nothingToArchive, 1);
  assert.equal(writes.length, 2, "nothing is written again");
  assert.equal(held.size, 2, "no duplicate copy");
});

test("a note held back is archived private, never wider", async () => {
  for (const visibility of ["private", "@supa-leads"]) {
    const world = context({ [PATH]: { text: TEXT, visibility } });
    await world.run({ dry_run: false });
    assert.equal(world.held.get(ARCHIVE).visibility, "private", visibility);
    assert.equal(world.writes[0].confirm_team_publish, undefined);
  }
});

test("a note whose open asks would count differently is left untouched and reported", async () => {
  const twin = MAIL([
    "- 2026-12-03T18:00:00.000Z billy to everyone: [topic: First] one",
    "- 2026-12-03T18:00:00.000Z @seyi to workhorse: [topic: Second] two",
    "- 2026-12-03T19:00:00.000Z billy to everyone [close] [re 2026-12-03T18:00:00.000Z]: closed",
  ]);
  const { held, writes, run } = context({ [PATH]: { text: twin, visibility: "team" }, "areas/ops/mail/seyi.md": { text: TEXT, visibility: "team" } });
  const { json } = await run({ dry_run: false });
  const left = json.notes.find((note) => note.path === PATH);
  assert.match(left.skipped, /^left as it is/);
  assert.equal(left.openBefore, left.openAfter);
  assert.equal(held.get(PATH).text, twin);
  assert.equal(held.has(ARCHIVE), false);
  assert.equal(writes.some((write) => write.path === PATH || write.path === ARCHIVE), false);
  assert.equal(json.totals.notes, 1, "the other note is archived");
  assert.equal(json.totals.skipped, 1);
});

test("a run that lost the race to a new line finishes on the next run without losing it", async () => {
  const { held, run } = context({ [PATH]: { text: TEXT, visibility: "team" } });
  // The archive copy from a run that was beaten to the live note: the live note then gained a line.
  held.set(ARCHIVE, { text: TEXT, etag: "a1", visibility: "team" });
  const grown = TEXT.replace("\n```\n", "\n- 2026-12-04T11:45:00.000Z workhorse (Claude) to everyone [re 2026-12-04T11:30:00.000Z]: Looking.\n```\n");
  held.set(PATH, { text: grown, etag: "e5", visibility: "team" });
  const { json } = await run({ dry_run: false });
  assert.equal(json.totals.notes, 1);
  assert.equal(held.get(ARCHIVE).text, grown, "the copy is the newer whole note, which holds every line the old copy did");
  assert.ok(held.get(PATH).text.includes("Looking."));
});

test("only an owner at the private tier may archive mail", async () => {
  for (const [role, scope] of [["editor", "private"], ["member", "private"], ["owner", "team"]]) {
    const { writes, run, held } = context({ [PATH]: { text: TEXT, visibility: "team" } }, { role });
    const { answer, said } = await run({ dry_run: false }, scope);
    assert.equal(answer.isError, true, `${role} ${scope}`);
    assert.match(said, /^refused: only an owner/);
    assert.equal(writes.length, 0);
    assert.equal(held.get(PATH).text, TEXT);
  }
  const chat = context({ [PATH]: { text: TEXT, visibility: "team" } });
  chat.store.actor.groupChat = true;
  assert.equal((await chat.run({ dry_run: false })).answer.isError, true);
  const bad = context({});
  assert.match((await bad.run({ prefixes: ["archive/mail-2026-12/areas/mail/"] })).said, /outside archive/);
  assert.match((await bad.run({ dry_run: "no" })).said, /dry_run is true/);
});

test("archived agent mail takes no new mail", async () => {
  const answer = await toolMailNote({}, "private", [], new Map(), { path: ARCHIVE, mail: { text: "hello", to: "workhorse", topic: "Hi" } });
  assert.equal(answer.isError, true);
  assert.match(answer.content[0].text, /archived mail/);
});

const OPEN_ID = "0199a000-0000-7000-8000-0000000000c1";
const OLD_ID = "0199a000-0000-7000-8000-0000000000c2";

async function objectWorld() {
  const { sql, transact } = durableSqlite();
  const store = { sql, transact, objects: texObjects(sql), rows: workspaceRows(sql) };
  store.rows.pinWorkspace("ws");
  store.rows.put([
    { id: "f1", path: "areas", kind: "folder", at: 1 },
    { id: "f2", path: "archive", kind: "folder", at: 1 },
    { id: "r1", noteId: OPEN_ID, path: PATH, kind: "file", at: 1, storageKey: `notes/${OPEN_ID}.md` },
    { id: "r2", noteId: OLD_ID, path: ARCHIVE, kind: "file", at: 1, storageKey: `notes/${OLD_ID}.md` },
  ]);
  store.rows.putRules({ etag: "m.1", accessVersion: 1, folders: [{ prefix: "areas", visibility: "team" }, { prefix: "archive", visibility: "team" }], notes: [] }, "member");
  store.rows.setHome("object");
  store.rows.markBackfilled(1);
  await store.objects.put(`notes/${OPEN_ID}.md`, planArchive(TEXT, { archivePath: ARCHIVE, now: NOW }).text);
  await store.objects.put(`notes/${OLD_ID}.md`, TEXT);
  const ask = async (op, fields) =>
    await (await serveWorkspaceStore(store, new Request(`https://tex-store.internal/${op}`, { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify({ ...fields, workspaceId: "ws" }) }))).json();
  return { store, ask };
}

const OWNER = { scope: "private", groups: [], audience: "member" };

test("archived mail is no mail folder: the every-folder read, the area view and the Mail page skip it", async () => {
  const { store, ask } = await objectWorld();
  assert.deepEqual(mailFoldersOf(store), ["areas/devops/mail/"]);
  const every = await ask(MAIL_OPS.THREADS, { every: true, all: true, ...OWNER });
  assert.deepEqual(every.notes.map((note) => note.path), [PATH]);
  // Named outright, an archive mail folder still reads nothing.
  const named = await ask(MAIL_OPS.THREADS, { prefixes: [`${ROOT}areas/devops/mail/`], all: true, ...OWNER });
  assert.deepEqual(named.notes, []);
  assert.deepEqual(threadsUnder(store, { sees: () => true }, { prefixes: [`${ROOT}areas/devops/mail/`], all: true, now: NOW }).notes, []);
  // The open asks every view counts are the live note's alone.
  const asks = every.notes.flatMap((note) => note.threads).filter((thread) => thread.state === "waiting").length;
  assert.equal(asks, threadsOf(parseMail(TEXT).events, Date.now()).filter((thread) => thread.state === "waiting").length);
  // The Mail page lists the live note, not its archive.
  const page = workspaceMailIndex(store.sql, store.objects).mail({}, () => true);
  assert.deepEqual(page.mail.map((note) => note.path), [PATH]);
});

function botSql() {
  const { sql } = durableSqlite();
  return sql;
}

test("a save that takes old lines out tells nobody, and archived mail wakes nobody", () => {
  assert.equal(areaOfMailNote(ARCHIVE), null);
  assert.equal(areaOfMailNote(PATH), "areas/devops");
  assert.equal(helperOfNote(`${ROOT}bots/seyi/capabilities/helpers/2026-12-05-x.md`), null);
  const notes = new Map();
  const told = [];
  const watch = botMailWatch(botSql(), {
    rows: { byNoteId: (id) => (notes.has(id) ? { path: notes.get(id).path } : null) },
    objects: { get: (key) => {
      const id = /^notes\/(.+)\.md$/.exec(key)?.[1];
      return notes.has(id) ? { body: new TextEncoder().encode(notes.get(id).text) } : null;
    } },
    facts: { props: ({ paths }) => ({ served: true, props: paths.filter((p) => p === "areas/devops/about.md").map((path) => ({ path, sealed: false, props: JSON.stringify({ properties: { owner: "Workhorse" } }) })) }) },
    tell: (message) => told.push(message),
    defer: () => {},
  });
  const save = (id, path, text) => {
    notes.set(id, { path, text });
    watch.noted(`notes/${id}.md`, { created: false, changed: true });
    watch.drain();
  };
  // The newest line is a close, so the archive leaves an older line newest.
  const withClosedLast = MAIL([...LINES, "- 2026-12-04T11:50:00.000Z @seyi to everyone [close] [re 2026-12-04T11:00:00.000Z]: done"]);
  save("n1", PATH, withClosedLast);
  const toldBefore = told.length;
  save("n1", PATH, planArchive(withClosedLast, { archivePath: ARCHIVE, now: NOW }).text);
  assert.equal(told.length, toldBefore, "an older line left newest is told to nobody again");
  save("n2", ARCHIVE, withClosedLast.replace("11:50:00", "11:55:00"));
  assert.equal(told.length, toldBefore, "a copy under archive/ wakes nobody");
});

test("a run archives at most limit notes and names the rest; the next run goes on with them", async () => {
  const paths = ["areas/a/mail/x.md", "areas/b/mail/x.md", "areas/c/mail/x.md"];
  const { held, run } = context(Object.fromEntries(paths.map((path) => [path, { text: TEXT, visibility: "team" }])));
  const first = await run({ dry_run: false, limit: 2 });
  assert.equal(first.json.totals.notes, 2);
  assert.equal(first.json.left, 1);
  assert.match(first.said, /1 mail notes are left for the next run/);
  const second = await run({ dry_run: false, limit: 2 });
  assert.equal(second.json.totals.notes, 1);
  assert.equal(second.json.left, undefined);
  assert.equal(second.json.nothingToArchive, 2, "the two archived first are passed over, not read again");
  assert.deepEqual(second.json.notes.map((note) => note.path), [paths[2]]);
  for (const path of paths) assert.equal(held.get(`${ROOT}${path}`).text, TEXT);
  const { said } = await run({ limit: 0 });
  assert.match(said, /limit is how many notes/);
});

/**
 * A synthetic mail note of `threads` asks, each answered and closed, the last left waiting where `open`: about 330
 * bytes a thread, so a note's size is set by how many it holds.
 */
function bigMail(seed, threads, { open = false } = {}) {
  const lines = ["- 2026-10-01T09:00:00.000Z workhorse (Claude) joined", "- 2026-10-01T09:01:00.000Z billy (Grok · @shyoh) joined"];
  let at = Date.parse("2026-10-02T00:00:00.000Z") + seed * 1000;
  for (let n = 0; n < threads; n += 1) {
    at += 3 * 60_000;
    const asked = new Date(at).toISOString();
    lines.push(`- ${asked} billy (Grok · @shyoh) to workhorse [ask]: [topic: Topic ${seed}-${n}] Please look at item ${n} of batch ${seed}, the logs say something odd.`);
    if (open && n === threads - 1) continue;
    lines.push(`- ${new Date(at + 60_000).toISOString()} workhorse (Claude) to billy [re ${asked}]: Looked: a stale cache, fixed and redeployed.`);
    lines.push(`- ${new Date(at + 120_000).toISOString()} billy (Grok · @shyoh) to everyone [close] [re ${asked}]: thanks, closing`);
  }
  return MAIL(lines);
}

/** A workspace of `count` mail notes, every third with an open ask, some of them large. */
function manyNotes(count) {
  const notes = {};
  for (let n = 0; n < count; n += 1) notes[`areas/a${String(n).padStart(3, "0")}/mail/billy.md`] = { text: bigMail(n, n % 5 === 0 ? 400 : 40 + n, { open: n % 3 === 0 }), visibility: "team" };
  return notes;
}

const statusOf = async (run) => (await run({ status: true })).json;

test("a run over many notes stops at its share of mail and names what is left", async () => {
  const notes = manyNotes(30);
  const { run, writes } = context(notes);
  const before = await statusOf(run);
  assert.equal(before.toArchive, 30);
  const { json, said } = await run({ dry_run: false });
  assert.equal(json.stopped, "size");
  assert.ok(json.totals.notes >= 1 && json.totals.notes < 30, `${json.totals.notes} archived`);
  assert.equal(json.left, 30 - json.notes.length);
  assert.match(said, /mail notes are left for the next run \(this one stopped at its share of mail\)/);
  // Within its share: what it read, less the last note's, was under the budget (the last may cross it, never start past it).
  const sizes = json.notes.map((note) => Buffer.byteLength(notes[note.path].text));
  assert.ok(sizes.slice(0, -1).reduce((sum, size) => sum + size, 0) <= BYTE_BUDGET);
  assert.equal(writes.length, json.totals.notes * 2);
  assert.equal(json.spent.kb, Math.round(sizes.reduce((sum, size) => sum + size, 0) / 1024));
});

test("a run stops at its time and at its limit, and always archives one note", async () => {
  // Each look at the run's clock moves it four seconds on.
  let time = 0;
  const timed = context(manyNotes(8), { clock: () => (time += 4_000) });
  const { json } = await timed.run({ dry_run: false });
  assert.equal(json.stopped, "time");
  assert.ok(json.totals.notes >= 1 && json.totals.notes <= Math.ceil(TIME_BUDGET_MS / 4_000));
  assert.equal(json.left, 8 - json.notes.length);

  const limited = context(manyNotes(8));
  const first = await limited.run({ dry_run: false, limit: 3 });
  assert.equal(first.json.stopped, "limit");
  assert.equal(first.json.totals.notes, 3);
  assert.equal(first.json.left, 5);

  // A note bigger than the whole budget is archived on its own, so a run never stands still.
  const huge = context({ "areas/big/mail/billy.md": { text: bigMail(1, Math.ceil(BYTE_BUDGET / 200)), visibility: "team" }, "areas/small/mail/billy.md": { text: TEXT, visibility: "team" } });
  const one = await huge.run({ dry_run: false });
  assert.equal(one.json.totals.notes, 1);
  assert.equal(one.json.left, 1);
  // Past the byte share and, at its size, past the memory share too, which is asked first.
  assert.equal(one.json.stopped, "memory");
  assert.ok(DEFAULT_LIMIT <= 50, "the default limit stays small enough for one request");
});

test("repeated runs finish every note, with the workspace's open asks the same before and after each", async () => {
  const notes = manyNotes(30);
  const { run, held } = context(notes);
  const start = await statusOf(run);
  let runs = 0;
  for (;;) {
    const { json } = await run({ dry_run: false });
    runs += 1;
    assert.equal(json.openAsks.before, start.openAsks);
    assert.equal(json.openAsks.after, start.openAsks);
    assert.equal(json.totals.skipped, 0);
    if (!json.left) break;
    assert.ok(runs < 30, "the runs finish");
  }
  assert.ok(runs > 1, "the work took more than one run");
  const end = await statusOf(run);
  assert.equal(end.toArchive, 0);
  assert.equal(end.closedLeft, 0);
  assert.equal(end.openAsks, start.openAsks);
  for (const [path, note] of Object.entries(notes)) {
    assert.equal(held.get(`${ROOT}${path}`).text, note.text, "every note's archive copy is the note as it was");
    assert.equal(threadsOf(parseMail(held.get(path).text).events, NOW).filter((thread) => thread.state === "closed").length, 0);
  }
});

test("notes already archived are passed over without reading them or their archive copies", async () => {
  const notes = manyNotes(6);
  const world = context(notes);
  assert.equal((await world.run({ dry_run: false, limit: 4 })).json.totals.notes, 4);
  world.reads.length = 0;
  const { json } = await world.run({ dry_run: false });
  // The two of the four still holding an open ask are listed with nothing closed; the two that held none are not listed.
  assert.equal(json.nothingToArchive, 2);
  assert.equal(json.totals.notes, 2);
  assert.deepEqual(json.notes.map((note) => note.path), Object.keys(notes).slice(4));
  const done = Object.keys(notes).slice(0, 4);
  for (const path of done) {
    assert.equal(world.reads.includes(path), false, `${path} is not read again`);
    assert.equal(world.reads.includes(`${ROOT}${path}`), false, `${path}'s archive copy is not read again`);
  }
  // The listing asked for counts, not every thread of every note.
  assert.ok(world.listings.every((options) => options?.counts === true && options?.all === true));
  // A dry run passes them over the same way: it reads only the list of notes left as they are.
  world.reads.length = 0;
  const dry = await world.run({});
  assert.equal(dry.json.totals.notes, 0);
  assert.deepEqual(world.reads, [skipsPathOf(ROOT)]);
});

test("status reads no note and writes nothing; an object that answers threads, not counts, is counted the same", async () => {
  const notes = manyNotes(5);
  const world = context(notes);
  const { json, said } = await world.run({ status: true });
  // No mail note: only the list of notes an earlier run left as they are.
  assert.deepEqual(world.reads, [skipsPathOf(ROOT)]);
  assert.equal(json.toArchive, 5);
  assert.equal(json.openAsks, 2);
  assert.match(said, /^5 mail notes still hold closed threads/);
  assert.match((await world.run({ status: true, dry_run: false })).said, /status reads no note/);
  assert.match((await world.run({ status: "yes" })).said, /status is true/);

  const older = context(notes, { counts: false });
  assert.deepEqual((await older.run({ status: true })).json, json);
  const ran = await older.run({ dry_run: false });
  assert.equal(ran.json.totals.notes, 5, "with no sizes said, the limit and the time still hold a run");
});

test("a save that fails outright ends the run with what it did said, and the next run finishes", async () => {
  const notes = manyNotes(4);
  const { held, run } = context(notes);
  // The first live rewrite of the run throws, as a save whose control plane is away does: its archive copy is written.
  const set = held.set.bind(held);
  let fail = true;
  held.set = (key, value) => {
    if (fail && !isArchivedPath(key)) {
      fail = false;
      throw new TypeError("control plane away");
    }
    return set(key, value);
  };
  const first = await run({ dry_run: false });
  assert.equal(first.json.stopped, "error");
  assert.equal(first.json.totals.notes, 0);
  assert.match(first.json.notes[0].skipped, /^not finished: the save failed \(TypeError\); run again to go on$/);
  assert.equal(first.json.left, 3);
  assert.equal(held.get(`${ROOT}${Object.keys(notes)[0]}`).text, Object.values(notes)[0].text, "its copy was written first");
  assert.equal(first.json.openAsks.after, first.json.openAsks.before);
  const second = await run({ dry_run: false });
  assert.equal(second.json.totals.notes, 4, "the note whose copy was written goes on from it");
  assert.equal((await statusOf(run)).toArchive, 0);
  for (const [path, note] of Object.entries(notes)) assert.equal(held.get(`${ROOT}${path}`).text, note.text);
});

test("the object lists a note by its counts and size, and a note the reader may not open by its counts only", async () => {
  const { ask } = await objectWorld();
  const every = await ask(MAIL_OPS.THREADS, { every: true, all: true, counts: true, ...OWNER });
  assert.equal(every.notes.length, 1);
  const [note] = every.notes;
  assert.equal(note.path, PATH);
  assert.equal(note.threads, undefined);
  assert.deepEqual(note.counts, { closed: 0, open: 4, waiting: 2 });
  assert.equal(note.bytes, Buffer.byteLength(planArchive(TEXT, { archivePath: ARCHIVE, now: NOW }).text));
  // A note the reader may not open: its counts, with no path and no size.
  const { store } = await objectWorld();
  const hidden = threadsUnder(store, { sees: () => false }, { prefixes: ["areas/devops/mail/"], all: true, counts: true, now: NOW });
  assert.deepEqual(hidden.notes, [{ path: null, folder: "areas/devops/mail/", counts: { closed: 0, open: 4, waiting: 2 } }]);
});

// One call fits the gateway's memory (2026-12-05: a run of 6 on @supa ended in "Worker exceeded memory limit", the
// isolate's 128 MB, and 19 other requests in that isolate died with it; runs of 1 and 2 always finished). Each note's
// saves leave work behind the response (the bucket's backup copy of the history the object hands back, the audit and
// activity records, the search projection), and a run used to hand all of its notes' work to `waitUntil` at once, so
// what each held stayed in memory until the last of it landed. A run now finishes each note's work before it reads the
// next. Measured on the gateway with its objects in one process (`node --expose-gc`, heap after `gc()` between notes,
// 60 synthetic mail notes, 3.2 MB, every tenth 400 to 1,500 threads, editing history on, the backup bucket answering
// in 100 ms): what a run held after each note grew by 0.10 to 0.35 MB a note before (a 197 KB note left 3.4 MB held
// after it), and by 0.03 MB a note after, with nothing held after a large one. The live peak of one note, sampled with
// `gc()` every 3 ms, was about 8 times its size (1.6 MB for a 197 KB note); `NOTE_PEAK_FACTOR` is four times that.
// Sabotage record (applied, run, named test observed failing, reverted):
// 13. The per-note `drain` dropped from the run loop → "a run at default args over many notes, some large, holds no
//     note's work past the note" fails (held heap grows by each note's work).
// 14. `stillLeft` always false (no note passed over) → "a note left as it is is remembered, and later runs pass it over
//     unread until it changes" fails.
// 15. The memory check dropped from the run loop → "a run stops at its share of memory by its own estimate" fails.

const v8gc = async () => {
  const v8 = await import("node:v8");
  const vm = await import("node:vm");
  v8.setFlagsFromString("--expose-gc");
  return vm.runInNewContext("gc");
};

test("a run at default args over many notes, some large, holds no note's work past the note", async () => {
  const gc = await v8gc();
  const notes = {};
  for (let n = 0; n < 24; n += 1) notes[`areas/a${String(n).padStart(3, "0")}/mail/billy.md`] = { text: bigMail(n, n % 6 === 0 ? 300 : 20 + n), visibility: "team" };
  const world = context(notes);
  // Each save leaves 2 MB of work behind the response for 150 ms, as the bucket's backup copy of its history does.
  const HOLD = 2 * 1024 * 1024;
  const write = world.deps.write;
  world.deps.write = async (...args) => {
    const answer = await write(...args);
    const copy = new Uint8Array(HOLD).fill(1);
    world.store.backupBehind.defer(new Promise((resolve) => setTimeout(() => resolve(copy.length), 150)));
    return answer;
  };
  // The memory held when each note is first read, after a full collection.
  const heldAt = [];
  const read = world.deps.read;
  world.deps.read = async (...args) => {
    if (!isArchivedPath(args[4])) {
      gc();
      // An isolate's memory is its heap and its buffers both (node keeps a buffer's bytes off the heap).
      const { heapUsed, arrayBuffers } = process.memoryUsage();
      heldAt.push(heapUsed + arrayBuffers);
    }
    return await read(...args);
  };
  const { json } = await world.run({ dry_run: false });
  assert.ok(json.totals.notes >= 10, `${json.totals.notes} archived in one call at default args`);
  assert.equal(json.totals.skipped, 0);
  // Every save's work went to the request's `waitUntil`, and each had landed before the next note was read.
  assert.equal(world.deferred.length, json.totals.notes * 2);
  const grown = heldAt.at(-1) - heldAt[0];
  assert.ok(grown < 4 * HOLD, `held ${(grown / 1048576).toFixed(1)} MB more at the last note than at the first; ${json.totals.notes} notes each left ${2 * HOLD / 1048576} MB behind`);
  assert.ok(json.spent.mb > 0 && json.spent.mb * 1048576 <= MEMORY_BUDGET, `spent ${json.spent.mb} MB by its estimate`);
});

test("a run stops at its share of memory by its own estimate, and any default run fits it", async () => {
  // The largest run the byte share and the default limit allow is inside the memory share.
  assert.ok(memoryEstimate({ archived: DEFAULT_LIMIT, largest: BYTE_BUDGET }) <= MEMORY_BUDGET);
  assert.equal(memoryEstimate({ archived: 2, largest: 1000 }), 1000 * NOTE_PEAK_FACTOR + 2 * NOTE_KEPT_BYTES);
  // A note whose peak alone would pass the memory share is never started after another note: it runs first in a call.
  const big = bigMail(2, Math.ceil(MEMORY_BUDGET / NOTE_PEAK_FACTOR / 300));
  assert.ok(Buffer.byteLength(big) * NOTE_PEAK_FACTOR > MEMORY_BUDGET);
  const notes = { "areas/a/mail/billy.md": { text: TEXT, visibility: "team" }, "areas/b/mail/billy.md": { text: big, visibility: "team" } };
  const world = context(notes);
  const { json, said } = await world.run({ dry_run: false });
  assert.equal(json.stopped, "memory");
  assert.match(said, /stopped at its share of memory/);
  assert.equal(json.totals.notes, 1);
  assert.equal(json.left, 1);
  assert.equal(json.spent.mb, Math.round((memoryEstimate({ archived: 1, largest: Buffer.byteLength(TEXT) }) / 1048576) * 10) / 10);
  // The next call starts with it, alone, and finishes it.
  const next = await world.run({ dry_run: false });
  assert.equal(next.json.totals.notes, 1);
  assert.equal(next.json.left, undefined);
  assert.ok(next.json.spent.mb * 1048576 > MEMORY_BUDGET, "its own estimate says what it took");
});

test("a note left as it is is remembered, and later runs pass it over unread until it changes", async () => {
  const twin = MAIL([
    "- 2026-12-03T18:00:00.000Z billy to everyone: [topic: First] one",
    "- 2026-12-03T18:00:00.000Z @seyi to workhorse: [topic: Second] two",
    "- 2026-12-03T19:00:00.000Z billy to everyone [close] [re 2026-12-03T18:00:00.000Z]: closed",
  ]);
  const notes = { [PATH]: { text: twin, visibility: "team" }, ...manyNotes(3) };
  const world = context(notes);
  const first = await world.run({ dry_run: false });
  assert.match(first.json.notes.find((note) => note.path === PATH).skipped, /^left as it is/);
  assert.equal(first.json.remembered, 1);
  // Kept in one private note under the month's root: the note's path, size, closed threads and why. No words of the mail.
  const list = world.held.get(skipsPathOf(ROOT));
  assert.equal(list.visibility, "private");
  assert.deepEqual([...parseSkips(list.text).keys()], [PATH]);
  assert.equal(/First|Second/.test(list.text), false);
  const writesAfterFirst = world.writes.length;

  world.reads.length = 0;
  const second = await world.run({ dry_run: false });
  assert.equal(second.json.leftAsIs, 1);
  assert.equal(second.json.totals.skipped, 0);
  assert.equal(world.reads.includes(PATH), false, "the note left as it is is not read again");
  assert.equal(world.reads.includes(ARCHIVE), false, "nor its archive copy");
  assert.equal(world.writes.length, writesAfterFirst, "and nothing is written");
  const status = await statusOf(world.run);
  assert.equal(status.toArchive, 0);
  assert.equal(status.leftAsIs, 1);
  // A dry run passes it over too.
  world.reads.length = 0;
  await world.run({});
  assert.deepEqual(world.reads, [skipsPathOf(ROOT)]);

  // New mail in it: it is tried again (and, still reading differently, left again and remembered at its new size).
  world.held.set(PATH, { ...world.held.get(PATH), text: twin.replace("\n```\n", "\n- 2026-12-04T11:00:00.000Z billy to everyone: [topic: Third] three\n```\n"), etag: "e9" });
  world.reads.length = 0;
  const third = await world.run({ dry_run: false });
  assert.equal(world.reads.includes(PATH), true);
  assert.match(third.json.notes.find((note) => note.path === PATH).skipped, /^left as it is/);
  assert.equal(parseSkips(world.held.get(skipsPathOf(ROOT)).text).get(PATH).bytes, Buffer.byteLength(world.held.get(PATH).text));
  assert.equal(world.held.get(PATH).etag, "e9", "the note itself is still untouched");
});
