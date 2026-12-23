/**
 * Threads closed for a week leaving their notes by themselves behind an owner's Agent Mail page (`src/live/mailTidy.js`,
 * `src/workspaceStore/mailRows/tidy.js`, SUPA-292), through the gateway's own route, session and save path and a real
 * workspace object (`mailActWorld.mjs`). Made-up mail only.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { TIDY_GAP_MS, TIDY_NOTES, TIDY_RETRY_MS } from "../src/workspaceStore/mailRows/tidy.js";
import { mailTidyOn } from "../src/workspaceStore/mailRows/switch.js";
import { archiveRootFor } from "../src/mail/archive.js";
import { actWorld, mailNote } from "./mailActWorld.mjs";

const DAY = 24 * 60 * 60 * 1000;
const start = Date.now();
const daysAgo = (days, minutes = 0) => new Date(start - days * DAY + minutes * 60_000).toISOString();
// Every save adds a `created` and a `modified` date, as in production: the copy is never stored exactly as sent.
const TIDY = { CONTEXT_MAIL_TIDY: "on", CONTEXT_NOTE_DATES: "on" };

/** A conversation with one thread answered `days` ago, and one asked an hour ago. */
const chat = (days) =>
  mailNote("Mail", [
    { at: daysAgo(days), from: "atlas", to: "birch", text: "[topic: Old] Done yet?" },
    { at: daysAgo(days, 5), from: "birch", to: "atlas", text: "Yes, done.", replyTo: daysAgo(days) },
    { at: daysAgo(0, -60), from: "atlas", to: "birch", text: "[topic: New] And this?" },
  ]);
const at = (n) => `bots/nora/atlas/mail/m${n}.md`;

async function world({ settings = TIDY, on = true, notes = 1, days = 20 } = {}) {
  const w = await actWorld({ on, settings });
  // The workspace's Archive, which every workspace has.
  await w.put("archive/old-plan.md", "# Old plan\n");
  for (let n = 1; n <= notes; n += 1) await w.put(at(n), chat(days + notes - n));
  if (w.team.mailRows) while (w.team.mailRows.wake() !== null) await w.team.mailRows.run();
  const paths = Array.from({ length: notes }, (_, index) => at(index + 1));
  const copy = (path) => `${archiveRootFor(Date.now())}${path}`;
  return { ...w, copy, left: () => paths.filter((path) => /Done yet/.test(w.textAt(path))), moved: () => paths.filter((path) => /Done yet/.test(w.textAt(copy(path)) ?? "")) };
}

/** The clock moved on for everyone, for the length of `work`. */
async function later(ms, work) {
  const real = Date.now;
  Date.now = () => real() + ms;
  try {
    return await work();
  } finally {
    Date.now = real;
  }
}

test("an owner opening Agent Mail moves two notes' old threads, whole, and the rows follow", async () => {
  const w = await world({ notes: 5 });
  assert.equal((await w.page("nora")).status, 200);
  assert.deepEqual(w.moved(), [at(1), at(2)], "the longest closed go first");
  assert.equal(TIDY_NOTES, 2);
  assert.deepEqual(w.left(), [at(3), at(4), at(5)]);
  assert.match(w.textAt(at(1)), /And this\?/);
  assert.match(w.textAt(w.copy(at(1))), /Yes, done\./);
  assert.match(w.textAt(w.copy(at(1))), /^---\ncreated: /, "dates are on, as in production");
  const check = w.team.mailRows.writer.check({ scope: "private" });
  assert.deepEqual(check.differences, []);
  const rows = w.team.sql.exec("SELECT topic, state, archived FROM ws_mail_threads WHERE note_id = ? ORDER BY last_at", w.idAt(at(1))).toArray();
  assert.deepEqual(rows.map((row) => [row.topic, row.state, row.archived]), [["Old", "closed", w.idAt(w.copy(at(1)))], ["New", "waiting", null]]);
});

test("the new page's own reads and acts start it too, and a refused one does not", async () => {
  for (const body of [{ ask: "chats", view: "team" }, { start: { to: "pos-2", topic: "Hello", text: "Are you there?" } }]) {
    const w = await world();
    const answer = await w.page("nora", body);
    assert.equal(answer.status, 200, JSON.stringify(answer));
    assert.deepEqual(w.moved(), [at(1)], JSON.stringify(body));
  }
  const w = await world();
  assert.notEqual((await w.page("nora", { ask: "nothing" })).status, 200);
  assert.deepEqual(w.moved(), []);
});

test("a second page within the minute moves nothing, and the next minute goes on to the end", async () => {
  const w = await world({ notes: 5 });
  await Promise.all([w.page("nora"), w.page("nora")]);
  assert.equal(w.moved().length, 2);
  await w.page("nora");
  assert.equal(w.moved().length, 2);
  for (const minute of [1, 2]) await later(minute * (TIDY_GAP_MS + 5_000), () => w.page("nora"));
  assert.deepEqual(w.left(), []);
  assert.deepEqual(w.team.mailRows.writer.check({ scope: "private" }).differences, []);
});

test("off by default, and off again at once when either switch goes off", async () => {
  for (const options of [{ settings: {} }, { settings: { CONTEXT_MAIL_TIDY: "1" } }, { on: false }]) {
    const w = await world(options);
    await w.page("nora");
    assert.deepEqual(w.moved(), [], JSON.stringify(options));
  }
  // Each side asks for itself: the gateway before it calls, and the object before it hands out a note.
  assert.equal(mailTidyOn({ CONTEXT_MAIL_TIDY: "on" }), false, "never without the rows");
  const rowsOnly = await world({ settings: {} });
  assert.deepEqual(rowsOnly.team.mailRows.tidy({ scope: "private" }, { sees: () => true }), { served: false });
  const w = await world({ notes: 3 });
  await w.page("nora");
  w.env.CONTEXT_MAIL_TIDY = "off";
  await later(TIDY_GAP_MS * 2, () => w.page("nora"));
  assert.deepEqual(w.left(), [at(3)]);
});

test("only an owner in the app starts it, and the object hands notes to nobody else", async () => {
  const w = await world();
  for (const who of ["kim", "lee", "noraAi"]) {
    await w.page(who);
    assert.deepEqual(w.moved(), [], who);
  }
  const judge = { sees: () => true };
  assert.deepEqual(w.team.mailRows.tidy({ scope: "team" }, judge), { served: true, ok: false, reason: "owner" });
  assert.deepEqual(w.team.mailRows.tidy({ scope: "private" }, { sees: () => false }).paths, []);
  const mine = await world();
  await mine.page("nora");
  assert.deepEqual(mine.moved(), [at(1)], "the same page, opened by the owner");
});

test("a thread closed for less than a week stays, and nothing starts before every note is read", async () => {
  const young = await world({ days: 6 });
  assert.deepEqual(young.team.mailRows.tidy({ scope: "private" }, { sees: () => true }).paths, []);
  await later(TIDY_GAP_MS * 2, () => young.page("nora"));
  assert.deepEqual(young.moved(), []);

  const w = await actWorld({ settings: TIDY });
  await w.put("archive/old-plan.md", "# Old plan\n");
  await w.put(at(1), chat(20));
  assert.equal(w.team.mailRows.writer.ready(), false);
  await w.page("nora");
  assert.match(w.textAt(at(1)), /Done yet/);
  while (w.team.mailRows.wake() !== null) await w.team.mailRows.run();
  await w.page("nora");
  assert.doesNotMatch(w.textAt(at(1)), /Done yet/);
});

test("a note that could not be tidied waits a day, and does not hold up the others", async () => {
  const w = await world({ notes: 3 });
  const judge = { sees: () => true };
  const ask = (ms) => later(ms, async () => w.team.mailRows.tidy({ scope: "private" }, judge).paths);
  assert.deepEqual(await ask(0), [at(1), at(2)]);
  assert.deepEqual(await ask(TIDY_GAP_MS), [at(3)]);
  assert.deepEqual(await ask(2 * TIDY_GAP_MS), []);
  await w.team.objects.put(`notes/${w.idAt(at(2))}.md`, w.textAt(at(2)).replace("Mail", "Our mail"));
  assert.deepEqual(await ask(3 * TIDY_GAP_MS), [at(2)], "it changed, so it is tried again");
  assert.deepEqual(await ask(TIDY_RETRY_MS + 10 * TIDY_GAP_MS), [at(1), at(2)]);
});

test("mail in an ordinary note is never moved", async () => {
  const w = await world();
  await w.put("areas/plan.md", chat(30));
  await w.page("nora");
  assert.match(w.textAt("areas/plan.md"), /Done yet/);
  assert.deepEqual(w.moved(), [at(1)]);
});

test("it is kept in the workspace's record as automatic, and never counted as the owner's own reading or writing", async () => {
  const points = [];
  const w = await world({ settings: { ...TIDY, CALL_COUNTS: { writeDataPoint: (point) => points.push(point.blobs) } } });
  const saved = [];
  const outside = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const body = init?.body ?? (input instanceof Request ? await input.clone().text() : "");
    if (/audit/.test(String(input?.url ?? input))) saved.push(typeof body === "string" ? body : new TextDecoder().decode(body));
    return await outside(input, init);
  };
  try {
    await w.page("nora");
  } finally {
    globalThis.fetch = outside;
  }
  assert.deepEqual(w.moved(), [at(1)]);
  assert.deepEqual(points.filter(([kind]) => /^person/.test(kind)), []);
  const run = saved.filter((text) => text.startsWith("{")).map((text) => JSON.parse(text)).find((entry) => entry.action === "mail_archive");
  assert.deepEqual([run?.details.automatic, run?.details.closed_archived, run?.actor_user_id], [true, 1, "unora"]);
});
