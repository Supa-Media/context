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
import { test } from "node:test";
import assert from "node:assert/strict";
import mail from "../../../packages/shared/src/mail.cjs";
import mailThreads from "../../../packages/shared/src/texShared/mailThreads.cjs";
import { archiveCovered, archiveRootFor, isArchivedPath, planArchive } from "../src/mail/archive.js";
import { toolMailArchive } from "../src/tools/mailArchive.js";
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
function context(notes, { role = "owner" } = {}) {
  const held = new Map(Object.entries(notes).map(([path, note]) => [path, { etag: "e0", ...note }]));
  const writes = [];
  const records = [];
  let sequence = 0;
  const store = {
    actor: { role },
    objectMail: { threads: async (prefixes) => ({ notes: [...held.keys()].filter((path) => !isArchivedPath(path) && (prefixes === null || prefixes.some((prefix) => path.startsWith(prefix)))).map((path) => ({ path, threads: [] })), truncated: false }) },
  };
  const deps = {
    now: () => NOW,
    read: async (_store, _scope, _rules, _overrides, path) => {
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
  return { held, writes, records, run, store };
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
  assert.deepEqual(records[0], { action: "mail_archive", paths: [], details: { notes: 1, open_before: 2, open_after: 2, closed_archived: 3, skipped: 0, team_visible: false } });

  const again = await run({ dry_run: false });
  assert.equal(again.json.totals.notes, 0);
  assert.equal(again.json.notes[0].skipped, "already archived");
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
  assert.deepEqual(second.json.notes.filter((note) => note.skipped).map((note) => note.skipped), ["already archived", "already archived"]);
  for (const path of paths) assert.equal(held.get(`${ROOT}${path}`).text, TEXT);
  const { said } = await run({ limit: 0 });
  assert.match(said, /limit is how many notes/);
});
