// Mail threads in the area and org views (`projects/mail-threading/about.md`, draft 3 §3): the workspace object reads
// the threads under some mail folders (`workspaceStore/mailThreadsOp.js`), a note the reader may not open counted as
// "private thread" with nothing it says (Q5), and orient renders them (`orient/mailThreads.js`).
//
// Sabotage record (applied, run, named test observed failing, reverted; 2026-12-02):
//  1. `judge.sees(shaped)` in `mailThreadsOp.js` replaced with `true`
//     → "a thread in a note the reader may not open counts, and says nothing" fails.
//  2. The open-only filter in `threadsUnder` replaced with `() => true` (closed threads always kept)
//     → "the object lists the open threads directly in a mail folder, with their state" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { MAIL_OPS } from "../src/workspaceStore/mailOps.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { areaMailSummaries, areaThreadsSection, threadsMovedLines } from "../src/orient/mailThreads.js";
import mail from "../../../packages/shared/src/mail.cjs";

const OPEN_ID = "0199a000-0000-7000-8000-0000000000b1";
const SECRET_ID = "0199a000-0000-7000-8000-0000000000b2";
const DEEP_ID = "0199a000-0000-7000-8000-0000000000b3";
const OPEN = "areas/devops/mail/billy.md";
const SECRET = "areas/devops/mail/seyi.md";
const DEEP = "areas/devops/mail/old/x.md";
const HELD = {
  etag: "m.1",
  accessVersion: 1,
  folders: [{ prefix: "areas", visibility: "team" }],
  notes: [{ path: SECRET, visibility: "private" }],
};
const NOW = Date.parse("2026-12-02T16:00:00.000Z");
const MAIL = (lines) => `# Mail\n\n\`\`\`mail\n${lines.join("\n")}\n\`\`\`\n`;
const OPENER = "2026-12-01T10:00:00.000Z";
const LINES = [
  `- ${OPENER} billy (Grok) to workhorse [used 1%]: [topic: Memory to staging] Ship it?`,
  "- 2026-12-02T09:00:00.000Z billy (Grok) to everyone [used 0%]: [topic: Launch Monday] FYI",
  "- 2026-12-02T09:30:00.000Z billy (Grok) to everyone [used 0%]: [topic: Done thing] x",
  "- 2026-12-02T09:31:00.000Z billy (Grok) to everyone [close] [used 0%] [re 2026-12-02T09:30:00.000Z]: shipped",
];
const SECRET_LINES = ["- 2026-12-02T13:00:00.000Z @seyi to workhorse: [topic: Salary review] private words"];

async function world() {
  const { sql, transact } = durableSqlite();
  const store = { sql, transact, objects: texObjects(sql), rows: workspaceRows(sql) };
  store.rows.pinWorkspace("ws");
  store.rows.put([
    { id: "f1", path: "areas", kind: "folder", at: 1 },
    { id: "r1", noteId: OPEN_ID, path: OPEN, kind: "file", at: 1, storageKey: `notes/${OPEN_ID}.md` },
    { id: "r2", noteId: SECRET_ID, path: SECRET, kind: "file", at: 1, storageKey: `notes/${SECRET_ID}.md` },
    { id: "r3", noteId: DEEP_ID, path: DEEP, kind: "file", at: 1, storageKey: `notes/${DEEP_ID}.md` },
  ]);
  store.rows.putRules(HELD, "member");
  store.rows.setHome("object");
  store.rows.markBackfilled(1);
  await store.objects.put(`notes/${OPEN_ID}.md`, MAIL(LINES));
  await store.objects.put(`notes/${SECRET_ID}.md`, MAIL(SECRET_LINES));
  await store.objects.put(`notes/${DEEP_ID}.md`, MAIL(["- 2026-12-02T13:00:00.000Z billy to workhorse: [topic: Nested] not a mail note"]));
  const ask = async (op, fields) =>
    await (await serveWorkspaceStore(store, new Request(`https://tex-store.internal/${op}`, { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify({ ...fields, workspaceId: "ws" }) }))).json();
  return { ask };
}

const TEAM = { scope: "team", groups: [], audience: "member" };

test("the object lists the open threads directly in a mail folder, with their state", async () => {
  const { ask } = await world();
  const answer = await ask(MAIL_OPS.THREADS, { prefixes: ["areas/devops/mail/"], ...TEAM });
  assert.equal(answer.served, true);
  const open = answer.notes.find((note) => note.path === OPEN);
  assert.deepEqual(open.threads.map((thread) => [thread.topic, thread.state, thread.waitingOn]), [["Memory to staging", "waiting", "workhorse"], ["Launch Monday", "open", null]]);
  assert.equal(answer.notes.some((note) => note.path === DEEP), false, "a note in a folder below mail/ is not mail");
});

test("closed threads are left out unless all", async () => {
  const { ask } = await world();
  const answer = await ask(MAIL_OPS.THREADS, { prefixes: ["areas/devops/mail/"], all: true, ...TEAM });
  const open = answer.notes.find((note) => note.path === OPEN);
  assert.deepEqual(open.threads.map((thread) => thread.state), ["waiting", "open", "closed"]);
});

test("a thread in a note the reader may not open counts, and says nothing (Q5)", async () => {
  const { ask } = await world();
  const answer = await ask(MAIL_OPS.THREADS, { prefixes: ["areas/devops/mail/"], ...TEAM });
  const hidden = answer.notes.filter((note) => note.path === null);
  assert.equal(hidden.length, 1);
  assert.equal(hidden[0].folder, "areas/devops/mail/");
  assert.deepEqual(Object.keys(hidden[0].threads[0]).sort(), ["auto", "id", "kind", "lastAt", "private", "since", "state"]);
  assert.equal(hidden[0].threads[0].id, null);
  assert.doesNotMatch(JSON.stringify(answer), /Salary|private words|seyi\.md|@seyi/);
});

test("a malformed ask is refused, and only mail folders are read", async () => {
  const { ask } = await world();
  for (const prefixes of [[], ["areas/devops/"], ["areas/devops/mail"], "areas/devops/mail/"]) {
    const answer = await ask(MAIL_OPS.THREADS, { prefixes, ...TEAM });
    assert.notEqual(answer.served === true && Array.isArray(answer.notes), true, JSON.stringify(prefixes));
  }
});

/* -------------------------------------------------------------------------- */
/* Orient                                                                     */
/* -------------------------------------------------------------------------- */

function storeWith(notes) {
  return { objectMail: { threads: async (prefixes) => ({ notes: notes.filter((note) => prefixes.includes(note.folder)), truncated: false }) } };
}

const thread = (fields) => ({ id: "t_aaaa", kind: "ask", from: "billy", to: "workhorse", topic: "T", excerpt: "x", state: "waiting", waitingOn: "workhorse", since: "2026-12-02T13:00:00.000Z", lastAt: "2026-12-02T13:00:00.000Z", replies: 0, closedBy: null, reason: null, auto: false, ...fields });

test("an area's view lists asks waiting longest first, flags a day's wait, and keeps notes apart", async () => {
  const store = storeWith([
    {
      path: OPEN,
      folder: "areas/devops/mail/",
      threads: [
        thread({ id: "t_new1", topic: "Splice scan", waitingOn: "billy", since: "2026-12-02T13:00:00.000Z" }),
        thread({ id: "t_old1", topic: "Memory to staging", since: "2026-12-01T10:00:00.000Z" }),
        thread({ id: "t_note", kind: "note", to: "everyone", topic: "Launch Monday", state: "open", waitingOn: null, since: "2026-12-02T09:00:00.000Z", lastAt: "2026-12-02T09:00:00.000Z" }),
      ],
    },
    { path: null, folder: "areas/devops/mail/", threads: [{ id: null, kind: "ask", state: "waiting", since: "2026-12-02T15:00:00.000Z", lastAt: "2026-12-02T15:00:00.000Z", auto: false, private: true }] },
  ]);
  const section = await areaThreadsSection(store, "areas/devops", { now: NOW });
  const lines = section.split("\n");
  assert.equal(lines[0], "## Mail threads (open, as of 2026-12-02T16:00Z)");
  assert.equal(lines[1], "Waiting, longest first:");
  assert.equal(lines[2], `- t_old1 Memory to staging — billy → workhorse, waiting on workhorse 30h (over 24h), 0 replies · ${OPEN}`);
  assert.equal(lines[3], `- t_new1 Splice scan — billy → workhorse, waiting on billy 3h, 0 replies · ${OPEN}`);
  assert.equal(lines[4], "- private thread: waiting 1h");
  assert.equal(lines[5], "Notes and answered (nobody owes a reply):");
  assert.match(lines[6], /^- t_note Launch Monday — billy, open 7h, 0 replies/);
  assert.match(section, /orient \{ area, all: true \} lists them/);
});

test("the org view gives each area its open asks, longest wait and what moved, private threads counted", async () => {
  const store = storeWith([
    { path: OPEN, folder: "areas/devops/mail/", threads: [thread({ since: "2026-12-01T10:00:00.000Z", lastAt: "2026-12-02T15:00:00.000Z" })] },
    { path: null, folder: "areas/devops/mail/", threads: [{ id: null, kind: "ask", state: "waiting", since: "2026-12-02T15:00:00.000Z", lastAt: "2026-12-02T15:00:00.000Z", auto: false, private: true }] },
  ]);
  const summaries = await areaMailSummaries(store, ["areas/devops", "areas/growth"], { now: NOW });
  assert.equal(summaries.get("areas/devops"), "mail: 2 open asks, longest wait 30h (over 24h); 2 threads moved in 24h (as of 2026-12-02T16:00Z)");
  assert.equal(summaries.get("areas/growth"), "mail: no open asks (as of 2026-12-02T16:00Z)");
  // Where the object can't say, nothing is guessed.
  assert.equal((await areaMailSummaries({}, ["areas/devops"], { now: NOW })).size, 0);
  assert.equal(await areaThreadsSection({}, "areas/devops", { now: NOW }), null);
});

test("thread ids in fixtures are the ones the format gives", () => {
  assert.match(mail.threadIdOf(OPENER), /^t_[a-z0-9]{4}$/);
});

test("a check-in lists the threads its mail moved since the last check, newest first", async () => {
  const store = storeWith([
    {
      path: OPEN,
      folder: "areas/devops/mail/",
      threads: [
        thread({ id: "t_old1", topic: "Quiet one", lastAt: "2026-12-02T08:00:00.000Z" }),
        thread({ id: "t_new1", topic: "Splice scan", waitingOn: "billy", since: "2026-12-02T13:00:00.000Z", lastAt: "2026-12-02T13:00:00.000Z" }),
        thread({ id: "t_new2", topic: "Memory to staging", state: "answered", waitingOn: null, lastAt: "2026-12-02T15:00:00.000Z" }),
      ],
    },
  ]);
  const lines = await threadsMovedLines(store, [OPEN, "projects/plan.md"], { since: Date.parse("2026-12-02T12:00:00.000Z"), now: NOW });
  assert.deepEqual(lines, ["2 threads moved:", `- t_new2 Memory to staging (answered) · ${OPEN}`, `- t_new1 Splice scan (waiting on billy, 3h) · ${OPEN}`]);
  assert.deepEqual(await threadsMovedLines(store, ["projects/plan.md"], { now: NOW }), [], "only mail notes");
});
