// Threads closed for a week or more moved out of their live mail notes (`src/mail/archive.js`, `src/tools/mailArchive.js`,
// SUPA-292). Synthetic mail only.
//
import { test } from "node:test";
import assert from "node:assert/strict";
import mail from "../../../packages/shared/src/mail.cjs";
import mailThreads from "../../../packages/shared/src/texShared/mailThreads.cjs";
import { COPY_BYTES, MOVE_BYTES, addToCopy, archiveRootFor, copyPath, isAgentMailNote, isArchivedPath, planArchive, threadCounts } from "../src/mail/archive.js";
import { BYTE_BUDGET, DEFAULT_LIMIT, TIME_BUDGET_MS, toolMailArchive } from "../src/tools/mailArchive.js";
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

const NOW = Date.parse("2026-12-11T12:00:00.000Z");
const PATH = "areas/devops/mail/billy.md";
const ROOT = "archive/mail-2026-12/";
const ARCHIVE = `${ROOT}${PATH}`;
const MAIL = (lines) => `---\nkind: mail\n---\n# Mail with Billy\n\nOur notes above the mail stay.\n\n\`\`\`mail\n${lines.join("\n")}\n\`\`\`\n`;

const LINES = [
  "- 2026-11-20T09:00:00.000Z workhorse (Claude) joined",
  "- 2026-11-20T09:01:00.000Z billy (Grok · @wren) joined",
  // An untitled ask from before threads, quiet for days: closed as archived by reading.
  "- 2026-11-25T10:00:00.000Z billy (Grok · @wren) to workhorse [ask]: Old untitled ask from before threads",
  // Answered more than a day ago: closed by itself.
  "- 2026-12-02T16:00:00.000Z billy (Grok · @wren) to workhorse [ask]: [topic: Old answered] Did the deploy land?",
  "- 2026-12-02T17:00:00.000Z workhorse (Claude) to billy [re 2026-12-02T16:00:00.000Z]: It did.",
  // Closed by a close line.
  "- 2026-12-03T18:00:00.000Z billy (Grok · @wren) to workhorse [ask]: [topic: Closed one] Rotate the logs",
  "- 2026-12-03T19:00:00.000Z billy (Grok · @wren) to everyone [close] [re 2026-12-03T18:00:00.000Z]: done here",
  // Answered within the day: still in the open view.
  "- 2026-12-04T08:00:00.000Z billy (Grok · @wren) to workhorse [ask]: [topic: Answered today] Is staging green?",
  "- 2026-12-04T09:00:00.000Z workhorse (Claude) to billy [re 2026-12-04T08:00:00.000Z]: Green.",
  // An open ask with a due date and an until link, two lines long, acked: waiting.
  "- 2026-12-04T10:00:00.000Z billy (Grok · @wren) to workhorse [ask] [used 2%]: [topic: Ship memory] Due Friday, until [[projects/x/task.md]].",
  "    Second line of the ask.",
  "- 2026-12-04T10:30:00.000Z workhorse (Claude) to billy [ack] [re 2026-12-04T10:00:00.000Z]: noted",
  // A note to everyone: open, nobody owes a reply.
  "- 2026-12-04T11:00:00.000Z billy (Grok · @wren) to everyone: [topic: Launch Monday] We launch Monday.",
  // An untitled ask after launch, from a person: waiting, carried with a topic of its own words.
  "- 2026-12-04T11:30:00.000Z @nora to workhorse: Can you look at the logs?",
];
const TEXT = MAIL(LINES);

const OLD = [LINES[2], LINES[3], LINES[4], LINES[5], LINES[6]];
const LIVE = MAIL(LINES.filter((each) => !OLD.includes(each)));
const COPIED = `# Earlier mail\n\nThreads from ${PATH}, closed for a week or more.\n\n\`\`\`mail\n${OLD.join("\n")}\n\`\`\`\n`;
/** `copy` with everything `text` moves added, in as many goes as it takes. */
function moveAll(text) {
  const copies = [];
  for (let goes = 0; goes < 50; goes += 1) {
    const plan = planArchive(text, { now: NOW });
    if (plan.skip) return { text, copies, goes };
    assert.equal(plan.mismatch, undefined);
    let next = addToCopy(copies.at(-1) ?? null, plan.lines, PATH);
    if (next.full) next = addToCopy(null, plan.lines, PATH);
    else copies.pop();
    copies.push(next.text);
    text = plan.text;
  }
  throw new Error("the moves do not end");
}

test("only threads closed for a week leave; every other byte of the note stays", () => {
  const plan = planArchive(TEXT, { now: NOW });
  assert.equal(plan.mismatch, undefined);
  assert.deepEqual([plan.closedArchived, plan.carried, plan.openBefore, plan.openAfter, plan.oldLeft], [3, 4, 2, 2, 0]);
  assert.equal(plan.text, LIVE);
  assert.deepEqual(plan.lines, OLD);
  // Two of those that stay are closed already, by a day's quiet, but not for a week.
  assert.deepEqual(threadsOf(parseMail(plan.text).events, NOW).map((thread) => thread.state), ["closed", "waiting", "closed", "waiting"]);
  assert.deepEqual(threadCounts(threadsOf(parseMail(TEXT).events, NOW), NOW), { closed: 5, old: 3, open: 2, waiting: 2 });
  assert.equal(planArchive(plan.text, { now: NOW }).skip, "no threads closed for a week");
});

test("a mailbox joined before reads new mail after: joins kept, new lines new for it", () => {
  const plan = planArchive(TEXT, { now: NOW });
  assert.deepEqual(joinedNames(parseMail(plan.text).events), joinedNames(parseMail(TEXT).events));
  const { changes } = mail.appendMail(plan.text, { at: "2026-12-11T12:30:00.000Z", from: "billy", app: "Grok", to: "workhorse", text: "[topic: After the move] Still there?" });
  const next = changes.reduce((out, change) => out.slice(0, change.from) + change.insert + out.slice(change.to), plan.text);
  assert.deepEqual(newFor(parseMail(next).events, "workhorse", "2026-12-11T12:00:00.000Z").map((event) => event.at), ["2026-12-11T12:30:00.000Z"]);
});

test("two threads told apart only by their order move together or not at all", () => {
  const closed = "- 2026-12-01T19:00:00.000Z billy to everyone [close] [re 2026-12-01T18:00:00.000Z]: closed";
  const twins = [
    "- 2026-12-01T18:00:00.000Z billy to everyone: [topic: First] one",
    "- 2026-12-01T18:00:00.000Z @nora to workhorse [ask]: [topic: Second] two",
    closed,
  ];
  // The second still waits: moving the first would give it the first's id, and replies to it would go astray.
  assert.equal(planArchive(MAIL(twins), { now: NOW }).skip, "no threads closed for a week");
  const both = planArchive(MAIL([twins[0], twins[1].replace("workhorse [ask]", "everyone"), closed]), { now: NOW });
  assert.equal(both.closedArchived, 2);
  const copy = addToCopy(null, both.lines, PATH).text;
  assert.equal(addToCopy(copy, both.lines, PATH).added, 0);
});

test("a long history leaves a share at a time, into copies that stay small, with no line lost or doubled", () => {
  const text = bigMail(3, 3000, { open: true });
  const done = moveAll(text);
  assert.ok(done.goes >= 5, `${done.goes} goes`);
  assert.ok(done.copies.length >= 3);
  for (const copy of done.copies) assert.ok(copy.length <= COPY_BYTES);
  const linesIn = (note) => parseMail(note).events.map((event) => note.slice(event.start, event.end).trimEnd());
  assert.deepEqual([...done.copies, done.text].flatMap(linesIn).sort(), linesIn(text).sort());
  assert.ok(planArchive(text, { now: NOW }).lines.join("\n").length <= MOVE_BYTES);
});

test("a copy takes each line once, and another message at a line's time sends it to the next part", () => {
  assert.equal(addToCopy(null, OLD, PATH).text, COPIED);
  assert.deepEqual(addToCopy(COPIED, OLD, PATH), { text: COPIED, added: 0 });
  // A run that lost the race wrote part of it: the rest goes after.
  const some = addToCopy(null, OLD.slice(0, 2), PATH).text;
  assert.equal(addToCopy(some, OLD, PATH).text.split("Rotate the logs").length, 2);
  assert.equal(addToCopy(some, OLD, PATH).added, 3);
  // An opener the first archive runs carried with a topic and a pointer is the message the copy has.
  const carried = OLD[0].replace(": Old untitled", ": [topic: Old untitled ask] Old untitled") + `\n    Earlier mail in this note: ${ARCHIVE} (this line at 2026-11-25T10:00:00.000Z).`;
  assert.equal(addToCopy(COPIED, [carried], PATH).added, 0);
  assert.equal(addToCopy(COPIED, [OLD[0].replace("Old untitled", "Another")], PATH).full, true);
  assert.equal(addToCopy(COPIED.replace("Threads from", "x".repeat(COPY_BYTES)), [LINES[7]], PATH).full, true);
});

test("the archive root is the month's, copies are numbered, and every kind of mail note is moved from", () => {
  assert.equal(archiveRootFor(NOW), ROOT);
  assert.equal(copyPath(ROOT, PATH), ARCHIVE);
  assert.equal(copyPath(ROOT, PATH, 2), `${ROOT}areas/devops/mail/billy--2.md`);
  assert.equal(isArchivedPath(ARCHIVE), true);
  assert.equal(isArchivedPath(PATH), false);
  for (const path of [PATH, "inbox/mail/direct/pos-1--pos-3.md", "inbox/mail/direct/bot-a--bot-b.md", "inbox/mail/groups/launch.md", "projects/x/mail.md"]) assert.equal(isAgentMailNote(path), true, path);
  for (const path of [ARCHIVE, "projects/x/about.md", "areas/devops/mail/sheet.csv"]) assert.equal(isAgentMailNote(path), false, path);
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
      listed.push(counts && options?.counts === true ? { path, folder: "f", counts: threadCounts(threads, NOW), bytes: Buffer.byteLength(note.text) } : { path, folder: "f", threads });
    }
    return { notes: listed, truncated: false };
  };
  const store = {
    actor: { role },
    objectMail: { threads: async (prefixes, options) => listing(prefixes, options) },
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
  return { held, writes, records, reads, listings, run, store };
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

test("a run writes the copy at the note's own visibility, then rewrites the live note; a second run changes nothing", async () => {
  const { held, writes, records, run } = context({ [PATH]: { text: TEXT, visibility: "team" } });
  const { json } = await run({ dry_run: false });
  assert.deepEqual(json.totals, { notes: 1, openBefore: 2, openAfter: 2, closedArchived: 3, skipped: 0 });
  assert.equal(held.get(ARCHIVE).text, COPIED);
  assert.equal(held.get(ARCHIVE).visibility, "team");
  // The archive is written first, and the live note only after, against the version read.
  assert.deepEqual(writes.map((write) => write.path), [ARCHIVE, PATH]);
  assert.equal(writes[0].confirm_team_publish, true);
  assert.equal(writes[1].expected_etag, "e0");
  assert.equal(held.get(PATH).text, LIVE);
  // One activity entry: counts only, no path and no words.
  assert.equal(records.length, 1);
  assert.deepEqual(records[0], { action: "mail_archive", paths: [], details: { notes: 1, open_before: 2, open_after: 2, closed_archived: 3, skipped: 0, left: 0, team_visible: false } });

  const again = await run({ dry_run: false });
  assert.equal(again.json.totals.notes, 0);
  // Done: nothing old is left in it, so it is passed over unread.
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

test("a run that lost the race to a new line finishes on the next run without losing it", async () => {
  const { held, run } = context({ [PATH]: { text: TEXT, visibility: "team" } });
  // The archive copy from a run that was beaten to the live note: the live note then gained a line.
  held.set(ARCHIVE, { text: COPIED, etag: "a1", visibility: "team" });
  const grown = TEXT.replace("\n```\n", "\n- 2026-12-11T11:45:00.000Z workhorse (Claude) to @nora [re 2026-12-04T11:30:00.000Z]: Looking.\n```\n");
  held.set(PATH, { text: grown, etag: "e5", visibility: "team" });
  const { json } = await run({ dry_run: false });
  assert.equal(json.totals.notes, 1);
  assert.equal(held.get(ARCHIVE).text, COPIED, "nothing is added twice");
  assert.ok(held.get(PATH).text.includes("Looking."));
  assert.equal(held.get(PATH).text.includes("Rotate the logs"), false);
});

test("a second move in a month adds to the copy, and never widens it", async () => {
  const { held, writes, run } = context({ [PATH]: { text: TEXT, visibility: "team" } });
  held.set(ARCHIVE, { text: addToCopy(null, OLD.slice(0, 1), PATH).text, etag: "a1", visibility: "private" });
  const { json } = await run({ dry_run: false });
  assert.equal(json.notes[0].archived, true);
  assert.equal(held.get(ARCHIVE).text, COPIED);
  assert.equal(held.get(ARCHIVE).visibility, "private");
  assert.deepEqual([writes[0].expected_etag, writes[0].confirm_team_publish], ["a1", undefined]);
});

test("a save that adds dates to the copy does not stop the move", async () => {
  const { held, run } = context({ [PATH]: { text: TEXT, visibility: "team" } });
  const set = held.set.bind(held);
  held.set = (path, value) => set(path, isArchivedPath(path) ? { ...value, text: `---\ncreated: 2026-12-22\nmodified: 2026-12-22\n---\n${value.text}` } : value);
  const { json } = await run({ dry_run: false });
  assert.equal(json.notes[0].archived, true, json.notes[0].skipped);
  assert.equal(held.get(PATH).text.includes("Rotate the logs"), false);
});

test("a copy that does not read back with the same mail stops the move, and the live note is untouched", async () => {
  const { held, run } = context({ [PATH]: { text: TEXT, visibility: "team" } });
  const set = held.set.bind(held);
  held.set = (path, value) => set(path, isArchivedPath(path) ? { ...value, text: value.text.replace(OLD[0], OLD[0].slice(0, -1)) } : value);
  const { json } = await run({ dry_run: false });
  assert.match(json.notes[0].skipped, /did not read back/);
  assert.equal(json.notes[0].step, "read_back");
  assert.equal(held.get(PATH).text, TEXT);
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
  await store.objects.put(`notes/${OPEN_ID}.md`, LIVE);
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
  assert.equal(helperOfNote(`${ROOT}bots/nora/capabilities/helpers/2026-12-05-x.md`), null);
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
  const withClosedLast = MAIL([...LINES, "- 2026-12-04T11:50:00.000Z @nora to everyone [close] [re 2026-12-04T11:00:00.000Z]: done"]);
  save("n1", PATH, withClosedLast);
  const toldBefore = told.length;
  save("n1", PATH, planArchive(withClosedLast, { now: NOW }).text);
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
  for (const path of paths) assert.equal(held.get(path).text, LIVE);
  const { said } = await run({ limit: 0 });
  assert.match(said, /limit is how many notes/);
});

/**
 * A synthetic mail note of `threads` asks, each answered and closed, the last left waiting where `open`: about 330
 * bytes a thread, so a note's size is set by how many it holds.
 */
function bigMail(seed, threads, { open = false } = {}) {
  const lines = ["- 2026-10-01T09:00:00.000Z workhorse (Claude) joined", "- 2026-10-01T09:01:00.000Z billy (Grok · @wren) joined"];
  let at = Date.parse("2026-10-02T00:00:00.000Z") + seed * 1000;
  for (let n = 0; n < threads; n += 1) {
    at += 3 * 60_000;
    const asked = new Date(at).toISOString();
    lines.push(`- ${asked} billy (Grok · @wren) to workhorse [ask]: [topic: Topic ${seed}-${n}] Please look at item ${n} of batch ${seed}, the logs say something odd.`);
    if (open && n === threads - 1) continue;
    lines.push(`- ${new Date(at + 60_000).toISOString()} workhorse (Claude) to billy [re ${asked}]: Looked: a stale cache, fixed and redeployed.`);
    lines.push(`- ${new Date(at + 120_000).toISOString()} billy (Grok · @wren) to everyone [close] [re ${asked}]: thanks, closing`);
  }
  return MAIL(lines);
}

/** A workspace of `count` mail notes, every third with an open ask, some of them large. */
function manyNotes(count) {
  const notes = {};
  for (let n = 0; n < count; n += 1) notes[`areas/a${String(n).padStart(3, "0")}/mail/billy.md`] = { text: bigMail(n, n % 5 === 0 ? 250 : 40 + n, { open: n % 3 === 0 }), visibility: "team" };
  return notes;
}

const statusOf = async (run) => (await run({ status: true })).json;

test("a run over many notes stops at its share of mail and names what is left", async () => {
  const notes = manyNotes(30);
  const { run, writes } = context(notes);
  const before = await statusOf(run);
  assert.equal(before.toArchive, 30);
  const { json, said } = await run({ dry_run: false, limit: 200 });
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
  const { json } = await timed.run({ dry_run: false, limit: 200 });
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
  const one = await huge.run({ dry_run: false, limit: 200 });
  assert.equal(one.json.totals.notes, 1);
  assert.equal(one.json.left, 2, "the small note, and the big one, which leaves a share at a time");
  assert.equal(one.json.stopped, "size");
  assert.equal(DEFAULT_LIMIT, 2, "what production has carried every time (2026-12-05)");
});

test("repeated runs finish every note, with the workspace's open asks the same before and after each", async () => {
  const notes = manyNotes(30);
  const { run, held } = context(notes);
  const start = await statusOf(run);
  let runs = 0;
  for (;;) {
    const { json } = await run({ dry_run: false, limit: 200 });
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
    const both = [held.get(`${ROOT}${path}`).text, held.get(path).text].flatMap((text) => parseMail(text).events.map((event) => text.slice(event.start, event.end)));
    assert.deepEqual(both.sort(), parseMail(note.text).events.map((event) => note.text.slice(event.start, event.end)).sort(), "every line is in the copy or the live note, once");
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
  // A dry run passes them over the same way.
  world.reads.length = 0;
  const dry = await world.run({});
  assert.equal(dry.json.totals.notes, 0);
  assert.deepEqual(world.reads, []);
});

test("status reads no note and writes nothing; an object that answers threads, not counts, is counted the same", async () => {
  const notes = manyNotes(5);
  const world = context(notes);
  const { json, said } = await world.run({ status: true });
  assert.deepEqual(world.reads, []);
  assert.equal(json.toArchive, 5);
  assert.equal(json.openAsks, 2);
  assert.match(said, /^5 mail notes still hold threads closed for a week/);
  assert.match((await world.run({ status: true, dry_run: false })).said, /status reads no note/);
  assert.match((await world.run({ status: "yes" })).said, /status is true/);

  const older = context(notes, { counts: false });
  assert.deepEqual((await older.run({ status: true })).json, json);
  const ran = await older.run({ dry_run: false, limit: 200 });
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
  const first = await run({ dry_run: false, limit: 200 });
  assert.equal(first.json.stopped, "error");
  assert.equal(first.json.totals.notes, 0);
  assert.match(first.json.notes[0].skipped, /^not finished: the save failed \(TypeError\); run again to go on$/);
  assert.equal(first.json.left, 3);
  assert.ok(held.has(`${ROOT}${Object.keys(notes)[0]}`), "its copy was written first");
  assert.equal(first.json.openAsks.after, first.json.openAsks.before);
  const second = await run({ dry_run: false, limit: 200 });
  assert.equal(second.json.totals.notes, 4, "the note whose copy was written goes on from it");
  assert.equal((await statusOf(run)).toArchive, 0);
  for (const [path, note] of Object.entries(notes)) assert.equal(parseMail(held.get(`${ROOT}${path}`).text).events.length + parseMail(held.get(path).text).events.length, parseMail(note.text).events.length);
});

test("the object lists a note by its counts and size, and a note the reader may not open by its counts only", async (t) => {
  // The object's read counts threads at the wall clock, and two of the fixture's threads count as closed once it is far
  // enough past NOW (this test broke on 2026-12-05, main included). The clock is held at NOW, as `threadsUnder` is below.
  t.mock.method(Date, "now", () => NOW);
  const { ask } = await objectWorld();
  const every = await ask(MAIL_OPS.THREADS, { every: true, all: true, counts: true, ...OWNER });
  assert.equal(every.notes.length, 1);
  const [note] = every.notes;
  assert.equal(note.path, PATH);
  assert.equal(note.threads, undefined);
  assert.deepEqual(note.counts, { closed: 2, old: 0, open: 2, waiting: 2 });
  assert.equal(note.bytes, Buffer.byteLength(LIVE));
  // A note the reader may not open: its counts, with no path and no size.
  const { store } = await objectWorld();
  const hidden = threadsUnder(store, { sees: () => false }, { prefixes: ["areas/devops/mail/"], all: true, counts: true, now: NOW });
  assert.deepEqual(hidden.notes, [{ path: null, folder: "areas/devops/mail/", counts: { closed: 2, old: 0, open: 2, waiting: 2 } }]);
});
