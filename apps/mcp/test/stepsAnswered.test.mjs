/**
 * What waits, on whom and until when, answered from a sheet's rows, and from whom its last save asked where they can't
 * (`packages/projects/object/stepsAnswered.js`, SUPA-542), through the real object. Fake values only. The answers
 * expected here were those of the tables Projects kept for this before (`oldTables.js`).
 *
 * Sabotage, confirmed, each caught here: keep what a sheet said past its save, its project being parked, a move, new
 * rules or a renamed projects folder; tell of a sheet whose rows can't answer as if it asked nobody; leave a step to
 * nobody, or its sheet unread, when its owner's delegate changed; ask nobody when a finished project is taken up again;
 * read one again for a step handed over; lose a name with its folder; take the first step for the soonest due or the
 * longest waiting; forget when an ask was due, its start, or which save a sweep has seen; look at a sheet and never say
 * that it moved.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { appAsks } from "../src/apps/bindings/asks.js";
import { appDb } from "../src/apps/objectDb.js";
import { readHere, sheetsRead, stepsNow } from "../src/projects/objectRules.js";
import { serveMailRowAsk } from "../src/workspaceStore/mailRows/reads.js";
import { A, B, GRAPH, OWNERS, world } from "./stepsWorld.mjs";

const STEPS = { CONTEXT_LIFECYCLE_PINNED: "on", CONTEXT_LIFECYCLE_WAITING_ON: "on" };
const DUE = Date.parse("2026-12-08T15:00:00Z");
const DONE = Date.parse("2026-12-06T15:00:00Z");

/** What each open step asks a person, as Needs you is told it. */
function requested({ store, kept }) {
  const { app } = store.apps.of("projects");
  return kept("ws_obligations").filter((row) => row.receipt === null && row.owed_by.startsWith("@"))
    .map((row) => appAsks.of(row.thread).says({ db: appDb(store.sql), props: () => null, app: () => app }, row));
}

/** Everything the app tells of its open steps. */
function told({ lifecycleAsks: asks, store, kept }) {
  const id = (path) => store.rows.byPath(path).noteId;
  const items = kept("ws_bot_asks").filter((row) => row.kind === "doc").map((row) => ({ kind: "doc", bot: row.bot, note: store.rows.byNoteId(row.note_id).path, thread: row.thread_key }));
  const relay = { kind: "doc", note: A, thread: "lifecycle-relay:qa:keeper" };
  return JSON.parse(JSON.stringify({
    waiting: asks.waiting().sort(),
    aide: asks.waiting("aide"),
    other: asks.waiting("other"),
    lines: items.map((item) => asks.describe(item.bot, [item])[0]),
    // Handed to a bot no line names: it is told the step's first.
    handed: asks.describe("other", [items[0], relay]),
    pinned: ["aide", "keeper", "other"].map((bot) => [A, B].map((path) => asks.pinnedIn(bot, id(path)))),
    due: [A, B].map((path) => asks.nextDue(path)?.due ?? null),
    open: [A, B].map((path) => asks.firstOpen(path)?.step_name),
    unknown: asks.unknown(),
    requests: requested({ store, kept }),
  }));
}

async function both(t, env = {}) {
  const w = await world(t, { ...STEPS, ...env });
  await w.save(A, OWNERS, "a1");
  await w.save(B, GRAPH, "b1");
  return w;
}

test("the rows answer every question", async (t) => {
  t.mock.method(Date, "now", () => Date.parse("2026-12-07T15:00:00Z"));
  const now = told(await both(t));
  assert.deepEqual([now.waiting, now.aide, now.other, now.due, now.open], [["aide", "keeper"], ["aide"], [], [DUE, null], ["Check, twice", "Build it"]]);
  assert.deepEqual(now.unknown, [{ path: A, step: "qa", stepName: "Check, twice", name: "Nobody Here" }]);
  const line = ({ bot, lifecycle: { project, stepName, roles, via, since, unblock }, expects }) => [bot, project, stepName, `${roles}`, `${via}`, since, unblock.waitsOn, unblock.action, unblock.doneWhen, expects];
  const saved = Date.parse("2026-12-07T15:00:00Z");
  assert.deepEqual(now.lines.map(line), [
    ["aide", "a", "Check, twice", "owner", "Nora Quill", DONE, 'Nora Quill to do "Check, twice"', "Try it; then set qa to done in the sheet with by, at and the link", "It holds", "work"],
    ["keeper", "a", "Check, twice", "approve", "", DONE, 'your approval of "Check, twice"', "approve it by adding your name to its approved column", "It holds", "approval"],
    ["keeper", "b", "Build it", "owner", "", saved, 'keeper for "Build it"', "Build Record evidence and update state.", "It runs", "work"],
    ["aide", "b", "Review it", "owner", "", saved, 'Aide to have "Review it" checked', "write action seat_check, op start, step review, and give its answer to a new subagent", "Sound", "approval"],
  ]);
  assert.deepEqual([now.lines[2].lifecycle.stepAssigned, now.lines[0].lifecycle.stepAssigned], [true, undefined]);
  assert.deepEqual(now.handed[0].lifecycle, now.lines[0].lifecycle);
  assert.match(now.handed[1].relay, /Check, twice/);
  assert.deepEqual(now.pinned.map((bot) => bot.map((steps) => steps.map(({ step, roles }) => `${step} ${roles}`))), [[["qa owner"], ["review owner"]], [["qa approve"], ["build owner"]], [[], []]]);
  assert.deepEqual(now.requests, [{ request: "Check, twice — Try it", expects: "work" }, { request: "Look — Look at it", expects: "work" }]);
});

test("Needs you tells a person what their step asks, from the rows", async (t) => {
  const w = await both(t, { CONTEXT_MAIL_ROWS: "on" });
  const { you } = serveMailRowAsk(w.store, { ask: "asks", userId: "acct-ben", handles: ["@ben"] }, { sees: () => true }, { now: Date.now(), leftFirst: true });
  assert.deepEqual(you.filter((ask) => ask.note === A).map(({ interaction }) => [interaction.key, interaction.body, interaction.expects]), [["lifecycle:look", "Look — Look at it", "work"]]);
});

test("of two people one step asks, each is told their own, and one it asks twice the approval", async (t) => {
  const sheet = OWNERS.replace("verification,@ben,,", "verification,@ben,@nora,").replace("verification,Nora Quill,Keeper; Nobody Here", "verification,@ben,@ben");
  const w = await both(t);
  await w.save(A, sheet, "a2");
  const rows = told(w).requests;
  assert.deepEqual(rows.map(({ request, expects }) => `${request}: ${expects}`).sort(), ["Check, twice — Try it: approval", "Look — Look at it: approval", "Look — Look at it: work"]);
});

test("a save and a parked project are told at once", async (t) => {
  const w = await both(t);
  told(w);
  await w.save(A, OWNERS.replace("2026-12-08", "2026-12-09").replace("Nobody Here", "Someone Else"), "a2");
  assert.deepEqual([w.lifecycleAsks.nextDue(A).due, w.lifecycleAsks.unknown().map(({ name }) => name)], [DUE + 86_400_000, ["Someone Else"]]);
  await w.put(15, "projects/a/about.md", "---\nstatus: parked\n---\n");
  await w.settle();
  assert.deepEqual([w.lifecycleAsks.nextDue(A), w.lifecycleAsks.unknown(), w.lifecycleAsks.waiting("aide")], [undefined, [], []]);
});

test("a sheet the index left a row out of, or whose newest save it hasn't read, is told as its last save asked", async (t) => {
  t.mock.method(Date, "now", () => Date.parse("2026-12-07T15:00:00Z"));
  const w = await both(t);
  const whole = told(w);
  const twice = `${OWNERS}qa,Again,verification,Aide,,,,2026-12-20T15:00:00Z,,,\n`;
  await w.save(A, twice, "a2");
  const now = told(w);
  assert.equal(now.due[0], DUE);
  assert.deepEqual([now.waiting, now.pinned, now.open], [whole.waiting, whole.pinned, whole.open]);
  // Its lines say the step, who and since when, and not what its sheet's words were.
  const plain = (lines) => lines.map(({ lifecycle, ...line }) => ({ ...line, lifecycle: { ...lifecycle, doneWhen: null, unblock: null } }));
  assert.deepEqual(plain(now.lines), plain(whole.lines));
  assert.equal(now.lines[0].lifecycle.stepName, "Check, twice");
  assert.deepEqual(now.unknown, []);
  // A person is asked for the same kind of answer, by the step's name.
  assert.deepEqual(now.requests, whole.requests.map((each) => ({ ...each, request: each.request.split(" — ")[0] })));
  await w.save(A, OWNERS, "a3");
  assert.deepEqual(w.lifecycleAsks.waiting("keeper"), ["keeper"]);
  w.store.rows.put([{ ...w.store.rows.byPath(A), id: "row-41", kind: "file", etag: "a4", at: Date.now() }]);
  // Saved, and not handed over yet: nobody is woken from the copy before.
  assert.deepEqual(w.lifecycleAsks.waiting("keeper"), []);
});

test("asked again, a sheet's rows aren't read again", async (t) => {
  const w = await both(t);
  told(w);
  w.change("DELETE FROM ws_sheet_rows");
  assert.deepEqual(w.lifecycleAsks.unknown().map(({ name }) => name), ["Nobody Here"]);
  assert.equal(w.lifecycleAsks.nextDue(A).due, DUE);
});

test("a step whose owner's delegate changed stays with the one asked until its sheet is handed over again, which the next sweep asks for", async (t) => {
  const answer = async (delegate) => {
    const w = await both(t);
    const id = w.store.rows.byPath(A).noteId;
    const now = () => ({ waiting: w.lifecycleAsks.waiting().sort(), pinned: ["aide", "keeper"].map((bot) => w.lifecycleAsks.pinnedIn(bot, id)), due: w.lifecycleAsks.nextDue(A)?.due, lines: told(w).lines.filter((line) => line.note === A), requests: told(w).requests, unknown: told(w).unknown });
    while (w.lifecycleAsks.stale().length > 0) assert.fail("nothing waits to be read");
    await w.put(12, "areas/people/nora.md", `---\nkind: person\nname: Nora Quill\n${delegate}---\n`);
    // Its project saved, so the sheet is read again.
    await w.put(15, "projects/a/about.md", "---\nstatus: in progress\nupdated: 2026-12-08\n---\n");
    await w.settle();
    const before = now();
    const stale = w.lifecycleAsks.stale();
    await w.save(A, OWNERS, "a1");
    return { before, stale, after: now(), left: w.lifecycleAsks.stale() };
  };
  for (const [delegate, aides, keepers] of [["delegate: Keeper\n", 0, ["owner,approve"]], ["", 0, ["approve"]], ["delegate: Tex\n", 0, ["approve"]]]) {
    t.mock.method(Date, "now", () => Date.parse("2026-12-07T15:00:00Z"));
    const steps = await answer(delegate);
    assert.deepEqual([steps.before.waiting, steps.before.pinned.map((each) => each.length), steps.before.due], [["aide", "keeper"], [1, 1], DUE]);
    assert.deepEqual([steps.after.pinned[0].length, steps.after.pinned[1].map(({ roles }) => `${roles}`), steps.after.due], [aides, keepers, DUE]);
    assert.deepEqual([steps.stale, steps.left], [[A], []]);
  }
});

test("a finished project taken up again asks whom it asked before, at the next sweep and with nobody reading it", async (t) => {
  const answer = async () => {
    t.mock.method(Date, "now", () => Date.parse("2026-12-07T15:00:00Z"));
    const w = await both(t);
    const first = w.kept("ws_bot_asks").filter((row) => row.kind === "doc").map((row) => `${row.bot} ${row.thread_key}`).sort();
    const about = async (status, day) => {
      await w.put(15, "projects/a/about.md", `---\nstatus: ${status}\nupdated: 2026-12-0${day}\n---\n`);
      await w.put(16, "projects/b/about.md", `---\nstatus: ${status}\nassignee: Aide\nupdated: 2026-12-0${day}\n---\n`);
    };
    const queued = () => w.kept("ws_bot_asks").filter((row) => row.kind === "doc").map((row) => `${row.bot} ${row.thread_key}`).sort();
    // Each sweep as a check-in runs it: what it names is handed over, until it names nothing.
    const sweeps = async () => {
      await w.settle();
      let handed = 0;
      for (let round = 0; round < 4; round += 1) {
        const stale = w.lifecycleAsks.stale();
        if (stale.length === 0) return handed;
        for (const path of stale) await w.save(path, path === A ? OWNERS : GRAPH, path === A ? "a1" : "b1");
        handed += stale.length;
      }
      return assert.fail("handed over at every sweep");
    };
    await about("done", 8);
    await w.settle();
    told(w);
    await sweeps();
    const rests = queued();
    await about("in progress", 9);
    await sweeps();
    return { again: w.lifecycleAsks.waiting().sort(), queued: queued(), rests, first };
  };
  const steps = await answer();
  assert.deepEqual([steps.again, steps.queued], [["aide", "keeper"], steps.first]);
  assert.ok(steps.rests.length < steps.queued.length, "the finished one asked nobody meanwhile");
});

test("a project kept as one note is told as its note now says, finished and taken up again", async (t) => {
  t.mock.method(Date, "now", () => Date.parse("2026-12-07T15:00:00Z"));
  const w = await both(t);
  const C = "projects/c.lifecycle.csv";
  const status = async (now, day) => {
    await w.put(17, "projects/c.md", `---\nstatus: ${now}\nassignee: Aide\nupdated: 2026-12-0${day}\n---\n`);
    await w.settle();
    for (const path of w.lifecycleAsks.stale()) await w.save(path, GRAPH, "c1");
    assert.deepEqual(w.lifecycleAsks.stale(), []);
    return w.kept("ws_bot_asks").filter((row) => row.kind === "doc" && row.note === C).map((row) => `${row.bot} ${row.thread_key}`).sort();
  };
  await status("in progress", 7);
  await w.save(C, GRAPH, "c1");
  const open = await status("in progress", 7);
  assert.equal(open.length, 2);
  assert.deepEqual([await status("done", 8), await status("in progress", 9)], [[], open]);
});

test("the look has a sheet handed over whose step reaches another now, with nothing of its project saved", async (t) => {
  const w = await both(t);
  told(w);
  w.lifecycleAsks.stale();
  await w.put(12, "areas/people/nora.md", "---\nkind: person\nname: Nora Quill\ndelegate: Keeper\n---\n");
  await w.settle();
  told(w);
  assert.deepEqual(w.lifecycleAsks.stale(), []);
  assert.deepEqual(await w.said("lifecycle_steps_looked", w.some), [{ sheets: 2, moved: 1, unsure: 0 }]);
  assert.deepEqual(w.lifecycleAsks.stale(), [A]);
  await w.save(A, OWNERS, "a1");
  assert.deepEqual(w.lifecycleAsks.stale(), []);
  assert.deepEqual(await w.said("lifecycle_steps_looked", w.some), [], "not again for an hour");
});

test("a delegate taken away and given back is asked again, and a header the rows read otherwise is handed over once", async (t) => {
  t.mock.method(Date, "now", () => Date.parse("2026-12-07T15:00:00Z"));
  const w = await both(t);
  const sheet = OWNERS.trimEnd().split("\n").map((line, i) => `${line},${["waiting on", "", "Keeper", ""][i]}\n`).join("");
  let day = 8;
  const sweep = async (text) => {
    await w.put(15, "projects/a/about.md", `---\nstatus: in progress\nupdated: 2026-12-${String((day += 1)).padStart(2, "0")}\n---\n`);
    await w.settle();
    told(w);
    const stale = w.lifecycleAsks.stale();
    if (stale.includes(A)) await w.save(A, text, text === sheet ? "a2" : "a1");
    told(w);
    return stale;
  };
  const queue = () => w.kept("ws_bot_asks").filter((row) => row.kind === "doc" && row.note === A).map((row) => `${row.bot} ${row.thread_key}`).sort();
  const before = queue();
  await w.put(12, "areas/people/nora.md", "---\nkind: person\nname: Nora Quill\n---\n");
  await sweep(OWNERS);
  await w.put(12, "areas/people/nora.md", "---\nkind: person\nname: Nora Quill\ndelegate: Aide\n---\n");
  await sweep(OWNERS);
  assert.deepEqual(queue(), before);
  await w.save(A, sheet, "a2");
  told(w);
  await sweep(sheet);
  assert.deepEqual(await sweep(sheet), []);
});

test("a step handed over to another bot is still the first one's ask, and no reason to read its sheet again", async (t) => {
  const w = await both(t);
  w.change("UPDATE ws_bot_asks SET bot = 'other', handed_from = 'aide' WHERE bot = 'aide'");
  w.lifecycleAsks.treeChanged({ paths: null });
  w.lifecycleAsks.stale();
  assert.deepEqual([w.lifecycleAsks.waiting("other"), w.lifecycleAsks.nextDue(A).bot], [[], "aide"]);
});

test("a name with no inbox is still told after a folder above its sheet moves", async (t) => {
  const w = await both(t);
  assert.equal(w.lifecycleAsks.unknown().length, 1);
  for (const path of ["projects/a/about.md", A]) w.store.rows.put([{ ...w.store.rows.byPath(path), kind: "file", id: path === A ? "row-41" : "row-15", path: path.replace("/a/", "/c/"), at: Date.now() }]);
  w.lifecycleAsks.treeChanged({ paths: ["projects/a", "projects/c"] });
  assert.deepEqual(w.lifecycleAsks.unknown().map(({ path }) => path), ["projects/c/lifecycle.csv"]);
});

test("of several open steps, the soonest due and the longest waiting", async (t) => {
  const w = await both(t);
  await w.save(B, "id,step,type,assignee,depends_on,state,instructions,done_when,evidence,due\na,Later,manual,Aide,,pending,,,,2026-12-20T15:00:00Z\nb,Sooner,manual,Aide,,pending,,,,2026-12-10T15:00:00Z\n", "b2");
  w.change("UPDATE ws_last_asked SET since = 5 WHERE thread = 'lifecycle:b'");
  assert.deepEqual([w.lifecycleAsks.nextDue(B).step_name, w.lifecycleAsks.firstOpen(B).step_name], ["Sooner", "Sooner"]);
});

test("a project's row takes its next step from the rows", async (t) => {
  const w = await both(t);
  await w.call("ws.facts", { ask: "projectList", label: "SUPA", index: "serve", scope: "private", groups: [], audience: "member" });
  assert.equal(w.kept("ws_project_index").find((row) => row.next_step === "Check, twice")?.step_due, DUE);
});

test("each save knows what the one before asked, whatever became of the ask since", async (t) => {
  let at = Date.parse("2026-12-07T15:00:00Z");
  t.mock.method(Date, "now", () => at);
  const line = (id, state, more = {}) => [id, `Do ${id}`, "manual", more.assignee ?? "Aide", more.after ?? "", state, "", "", more.waiting ?? "", more.due ?? ""].join(",");
  const sheet = (...lines) => `id,step,type,assignee,depends_on,state,instructions,evidence,waiting_on,due\n${lines.join("\n")}\n`;
  const saves = [
    sheet(line("a", "pending"), line("b", "pending", { after: "a" }), line("c", "blocked")),
    // Taken up; unblocked; due now.
    sheet(line("a", "active"), line("b", "pending", { after: "a" }), line("c", "pending", { due: "2026-12-10T15:00:00Z" })),
    // The same again: nobody is asked anew.
    sheet(line("a", "active"), line("b", "pending", { after: "a" }), line("c", "pending", { due: "2026-12-10T15:00:00Z" })),
    // On to another, and waiting on another.
    sheet(line("a", "active", { assignee: "Keeper" }), line("b", "pending", { after: "a" }), line("c", "active", { waiting: "Keeper" })),
    // Handed over in the bots' queue, with no save of the sheet.
    "UPDATE ws_bot_asks SET handed_from = bot, bot = 'other' WHERE thread_key = 'lifecycle:c'",
    sheet(line("a", "failed", { assignee: "Keeper" }), line("b", "pending", { after: "a" }), line("c", "active")),
    // The same again, while it is with the other.
    sheet(line("a", "failed", { assignee: "Keeper" }), line("b", "pending", { after: "a" }), line("c", "active")),
    // Handed to the very bot the sheet then names.
    "UPDATE ws_bot_asks SET handed_from = bot, bot = 'keeper' WHERE thread_key = 'lifecycle:c' AND bot = 'other'",
    sheet(line("a", "pending", { assignee: "Keeper" }), line("b", "pending", { after: "a" }), line("c", "active", { assignee: "Keeper" })),
    sheet(line("a", "done", { assignee: "Keeper" }), line("b", "pending", { after: "a" }), line("c", "active", { assignee: "Keeper" })),
    // The queue's row is gone, the sheet's ask is not.
    "DELETE FROM ws_bot_asks WHERE thread_key = 'lifecycle:b'",
    sheet(line("a", "done", { assignee: "Keeper" }), line("b", "active", { after: "a" }), line("c", "active", { assignee: "Keeper" })),
    // Nobody with an inbox, then the first again; and one asked again, from its start again.
    sheet(line("a", "done", { assignee: "Keeper" }), line("b", "active", { after: "a", assignee: "Nobody Here" }), line("c", "active", { assignee: "Keeper" })),
    sheet(line("a", "pending", { assignee: "Keeper" }), line("b", "active", { after: "a" }), line("c", "done")),
    sheet(line("a", "done"), line("b", "done"), line("c", "done")),
  ];
  // After each, whom the bots' queue has asked and how many hours in, and what the log of asks gained.
  const EXPECTED = [
    [["aide a 1", "aide c 1"], ["opened aide", "opened aide"]],
    [["aide a 1", "aide c 2 due"], []],
    [["aide a 1", "aide c 2 due"], []],
    [["keeper a 4", "keeper c 4"], ["reassigned aide>keeper moved", "opened keeper", "reassigned aide>keeper moved", "opened keeper"]],
    [["keeper a 4", "other c 4 from keeper"], []],
    [["other c 4 from keeper", "aide a 6", "aide c 6"], ["reassigned keeper>aide moved", "opened aide", "reassigned keeper>aide moved", "opened aide"]],
    [["other c 4 from keeper", "aide a 6", "aide c 6"], []],
    [["keeper c 4 from other", "aide a 6", "aide c 6"], []],
    [["keeper c 9 from other", "keeper a 9"], ["reassigned aide>keeper moved", "opened keeper", "reassigned aide>keeper moved", "opened keeper"]],
    [["keeper c 9 from other", "aide b 10"], ["fulfilled keeper moved", "opened aide"]],
    [["keeper c 9 from other"], []],
    [["keeper c 9 from other", "aide b 12"], []],
    [["keeper c 9 from other"], ["fulfilled aide moved"]],
    [["keeper a 14"], ["fulfilled keeper moved", "opened keeper"]],
    [[], ["fulfilled keeper moved"]],
  ];
  const w = await world(t, STEPS);
  const start = at;
  const hours = (time) => (time - start) / 3_600_000;
  let logged = 0;
  for (const [n, text] of saves.entries()) {
    at += 3_600_000;
    if (text.startsWith("id,")) await w.save(B, text, `b${n}`);
    else w.change(text);
    const log = w.kept("ws_obligation_events").map(({ event, bot, to_bot: to, outcome }) => `${event} ${bot}${to ? `>${to}` : ""} ${outcome ?? ""}`.trim());
    const queue = w.kept("ws_bot_asks").filter((row) => row.kind === "doc").map(({ bot, thread_key: thread, at: asked, due, handed_from: from }) => `${bot} ${thread.slice("lifecycle:".length)} ${hours(asked)}${due ? " due" : ""}${from ? ` from ${from}` : ""}`);
    assert.deepEqual([queue, log.slice(logged)], EXPECTED[n], `after save ${n + 1}`);
    logged = log.length;
  }
});

test("a sweep knows which saves it has seen from the record", async (t) => {
  const w = await both(t);
  const id = w.store.rows.byPath(A).noteId;
  const stale = () => (w.lifecycleAsks.treeChanged({ paths: null }), w.lifecycleAsks.stale());
  assert.deepEqual(stale(), [], "both seen");
  w.change(`UPDATE ws_last_read SET etag = 'a0' WHERE note_id = '${id}'`);
  assert.deepEqual(stale(), [A], "saved since");
  w.change(`UPDATE ws_last_read SET etag = 'a1', said = 'routing-v2:' WHERE note_id = '${id}'`);
  assert.deepEqual(stale(), [A], "read under older rules");
  await w.save(A, OWNERS, "a2");
  await w.save(B, GRAPH, "b2");
  w.change("DELETE FROM ws_last_read");
  assert.deepEqual(stale(), [A, B], "never read");
});

test("a parked project's sheet and an archived one are let go once", async (t) => {
  const w = await both(t);
  const said = () => Object.fromEntries(w.kept("ws_last_read").map(({ note_id: id, said: mode }) => [id.slice(-2), mode]));
  await w.put(15, "projects/a/about.md", "---\nstatus: parked\n---\n", 3);
  await w.settle();
  w.lifecycleAsks.stale();
  assert.equal(said()["41"], "project-parked");
  assert.deepEqual(w.kept("ws_bot_asks").filter((row) => row.note_id.endsWith("41") && row.kind === "doc"), []);
  w.store.rows.put([{ id: "row-42", noteId: w.store.rows.byPath(B).noteId, path: "archive/projects/b/lifecycle.csv", kind: "file", etag: "b1", size: GRAPH.length, at: Date.now() }]);
  w.lifecycleAsks.treeChanged({ paths: null });
  w.lifecycleAsks.stale();
  assert.equal(said()["42"], "project-archived");
  assert.deepEqual(w.kept("ws_bot_asks").filter((row) => row.kind === "doc"), []);
});

test("after a gateway without Projects every sheet it may have let go is read again, but for one that asks nobody", async (t) => {
  const w = await both(t);
  const [a, b] = [A, B].map((path) => w.store.rows.byPath(path).noteId);
  w.change(`UPDATE ws_last_read SET said = 'project-parked' WHERE note_id = '${b}'`);
  const read = sheetsRead({ db: appDb(w.store.sql) });
  read.again();
  assert.deepEqual([read.of(a).mode, read.of(b).mode, read.all().get(a).mode], ["", "project-parked", ""]);
  assert.deepEqual([a, b].map((id) => readHere(appDb(w.store.sql), id).mode), ["", "project-parked"]);
});

test("what a sheet said is dropped when it moves, the rules change or the projects folder does, and by nothing else", () => {
  const at = { path: "projects/a/lifecycle.csv", roots: ["projects"], rules: "one" };
  let read = 0;
  const steps = stepsNow({
    db: { lastAsked: () => ({ of: () => [] }) },
    rows: { byNoteId: () => ({ path: at.path, etag: "e" }), byPath: () => ({ etag: "e" }) },
    sheets: () => new Map([["n", { etag: "e", rows: [{ id: "a", line: 2, values: {} }] }]]),
    routing: { stepsOf: () => [{ id: "a", step: "Do it" }], routed: (_path, list) => (read += 1, { wanted: new Map(), own: [], unknown: list.map((step) => ({ step, name: "Nobody" })) }) },
    asked: () => [], files: () => [{ note_id: "n", path: at.path }], roots: () => at.roots, parked: () => false, rules: () => at.rules, now: () => 1,
  });
  const names = () => steps.unreached(() => []).map(({ path, project }) => `${path} ${project}`);
  assert.deepEqual([names(), names(), read], [["projects/a/lifecycle.csv a"], ["projects/a/lifecycle.csv a"], 1]);
  at.path = "work/a/lifecycle.csv";
  steps.changed("n");
  assert.deepEqual(names(), [], "in no projects folder, it asks nobody");
  at.roots = ["work"];
  steps.moved();
  steps.changed("n");
  assert.deepEqual([names(), read], [["work/a/lifecycle.csv a"], 3]);
  at.path = "work/b/lifecycle.csv";
  steps.asks("n");
  assert.equal(read, 4);
  at.rules = "two";
  steps.asks("n");
  steps.asks("n");
  assert.equal(read, 5);
  steps.allChanged();
  assert.deepEqual([names(), read], [["work/b/lifecycle.csv b"], 6]);
});
