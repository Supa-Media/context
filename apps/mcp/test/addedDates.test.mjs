/**
 * Date keys on every note (`notes/addedDates.js`, `CONTEXT_NOTE_DATES`; the owner via Billy t_8iuz, 2026-12-09): with the
 * flag on, a save adds a missing `created` and `modified`, an agent's rewrite that drops them gets them back as they
 * were, and the backfill adds them from version history. With it off, nothing changes.
 *
 * ## Sabotage record
 *
 * Dropping `store.addDates` from `adding` (always on) failed "off by default: a note without keys is left as it was".
 * Taking `previous`'s values out of `addDateKeys` failed "a rewrite that dropped the keys gets them back". Using
 * `contentChanged` for the added `modified` failed the same test (the dropped lines read as content). Leaving `missing`
 * out of the `dateGaps` ask failed "the backfill adds the keys, created from the oldest version".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { readDocument, replaceText } from "@context/collaboration";
import { addDateKeys, addsDatesAt, contentChangedBesideDates, missingDateKeys, noteDatesOn } from "../src/notes/addedDates.js";
import { datedForWrite, fillDatesPage, stampAfterQuiet } from "../src/notes/dateStamp.js";
import { dateFactAsks } from "../src/workspaceStore/dateFacts.js";

const CREATED = Date.UTC(2026, 2, 14, 14, 5, 9); // 2026-03-14T09:05:09-05:00 in Chicago
const SAVED = Date.UTC(2026, 10, 10, 3, 34, 0); // 2026-11-09T21:34:00-06:00 in Chicago
const NOW = Date.UTC(2026, 11, 9, 18, 0, 0); // 2026-12-09T12:00:00-06:00 in Chicago
const ZONE = "America/Chicago";

test("the flag covers every workspace, a named list, or none", () => {
  assert.equal(noteDatesOn({}, { workspaceSlug: "supa" }), false);
  assert.equal(noteDatesOn({ CONTEXT_NOTE_DATES: "off" }, { workspaceSlug: "supa" }), false);
  assert.equal(noteDatesOn({ CONTEXT_NOTE_DATES: "on" }, { workspaceSlug: "supa" }), true);
  assert.equal(noteDatesOn({ CONTEXT_NOTE_DATES: "@supa, @alice" }, { workspaceSlug: "supa" }), true);
  assert.equal(noteDatesOn({ CONTEXT_NOTE_DATES: "@supa" }, { workspaceSlug: "supabase" }), false);
  assert.equal(noteDatesOn({ CONTEXT_NOTE_DATES: "@supa" }, {}), false);
});

test("only plain notes get keys: not pages, layouts, sheets, encrypted or empty notes", () => {
  assert.equal(addsDatesAt("projects/a.md"), true);
  assert.equal(addsDatesAt("projects/v1.2 notes.md"), true);
  assert.equal(addsDatesAt("website/home.page.md"), false);
  assert.equal(addsDatesAt("website/form.html.md"), false);
  assert.equal(addsDatesAt("data/rows.csv"), false);
  assert.equal(addsDatesAt("activity.md"), false, "the change log is never given front matter");
  assert.equal(missingDateKeys("a.md", ""), false);
  assert.equal(missingDateKeys("a.md", "---\ndate created: x\nupdated: y\n---\n"), false, "any spelling counts");
  assert.equal(missingDateKeys("a.md", "---\ncreated: x\n---\n"), true);
});

test("keys go at the end of the front matter, or in a new one, in the note's own format", () => {
  const when = { previous: null, modifiedAt: SAVED, createdAt: CREATED, timeZone: ZONE };
  assert.equal(addDateKeys("a.md", "# A\n\nText.\n", when), "---\ncreated: 2026-03-14T09:05:09-05:00\nmodified: 2026-11-09T21:34:00-06:00\n---\n# A\n\nText.\n");
  assert.equal(addDateKeys("a.md", "---\ntitle: A\n---\n\nText.\n", when), "---\ntitle: A\ncreated: 2026-03-14T09:05:09-05:00\nmodified: 2026-11-09T21:34:00-06:00\n---\n\nText.\n");
  assert.equal(addDateKeys("a.md", "---\r\ntitle: A\r\nupdated: 2026-01-01\r\n---\r\nText.\r\n", when), "---\r\ntitle: A\r\nupdated: 2026-01-01\r\ncreated: 2026-03-14\r\n---\r\nText.\r\n");
  // No first-save time: created waits, modified does not.
  assert.equal(addDateKeys("a.md", "Text.\n", { ...when, createdAt: null }), "---\nmodified: 2026-11-09T21:34:00-06:00\n---\nText.\n");
  assert.equal(addDateKeys("site/a.page.md", "Text.\n", when), "Text.\n");
});

test("adding or dropping a date line is not content", () => {
  assert.equal(contentChangedBesideDates("---\ncreated: x\nmodified: y\n---\nA\n", "A\n"), false);
  assert.equal(contentChangedBesideDates("---\ntitle: T\ncreated: x\n---\nA\n", "---\ntitle: T\n---\nA\n"), false);
  assert.equal(contentChangedBesideDates("---\ncreated: x\n---\nA\n", "B\n"), true);
});

function datesStore({ addDates, created = CREATED, saved = SAVED } = {}) {
  return {
    addDates,
    async objectFacts(request) {
      if (request.ask === "dates") return { served: true, dates: { created, saved, style: null, zone: ZONE } };
      return { served: true };
    },
  };
}

test("off by default: a note without keys is left as it was", async () => {
  const content = "# A\n\nText.\n";
  assert.equal(await datedForWrite(datesStore({}), "projects/a.md", content, null, NOW), content);
  assert.equal(await datedForWrite(datesStore({ addDates: false }), "projects/a.md", content, "# A\n", NOW), content);
});

test("on: a new note gets created and modified now; an edit keeps created and moves modified", async () => {
  const store = datesStore({ addDates: true });
  const fresh = await datedForWrite(store, "projects/a.md", "# A\n", null, NOW);
  assert.equal(fresh, "---\ncreated: 2026-12-09T12:00:00-06:00\nmodified: 2026-12-09T12:00:00-06:00\n---\n# A\n");
  const edited = await datedForWrite(store, "projects/a.md", fresh.replace("# A", "# A, edited"), fresh, NOW + 60_000);
  assert.equal(edited, "---\ncreated: 2026-12-09T12:00:00-06:00\nmodified: 2026-12-09T12:01:00-06:00\n---\n# A, edited\n");
  // Tex's own folder is still left to Tex.
  assert.equal(await datedForWrite(store, "tex/skills/a.md", "# A\n", null, NOW), "# A\n");
});

test("a rewrite that dropped the keys gets them back as they were", async () => {
  const store = datesStore({ addDates: true });
  const stored = "---\ntitle: A\ncreated: 2025-01-02\nmodified: 2025-02-03\n---\nBody.\n";
  // The same note without its date lines: nothing changed, so both come back as they were.
  assert.equal(await datedForWrite(store, "projects/a.md", "---\ntitle: A\n---\nBody.\n", stored, NOW), stored);
  // A real change: created is kept, modified moves to now in the note's own format.
  assert.equal(
    await datedForWrite(store, "projects/a.md", "---\ntitle: A\n---\nBody, edited.\n", stored, NOW),
    "---\ntitle: A\ncreated: 2025-01-02\nmodified: 2026-12-09\n---\nBody, edited.\n",
  );
});

function collabStore({ addDates, gaps = [], versionsAt = [] } = {}) {
  const objects = new Map();
  let sequence = 0;
  const store = {
    addDates,
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true },
    async get(key) {
      const object = objects.get(key);
      return object ? { etag: object.etag, text: async () => object.text, body: object.text } : null;
    },
    async head(key) {
      const object = objects.get(key);
      return object ? { etag: object.etag, size: object.text.length } : null;
    },
    async put(key, value, options = {}) {
      const current = objects.get(key);
      if (options.onlyIf?.etagMatches !== undefined && current?.etag !== options.onlyIf.etagMatches) return null;
      if (options.onlyIf?.absent && current) return null;
      const etag = `e${++sequence}`;
      objects.set(key, { etag, text: typeof value === "string" ? value : new TextDecoder().decode(value) });
      return { etag };
    },
    async delete(key) {
      for (const one of Array.isArray(key) ? key : [key]) objects.delete(one);
    },
    async list({ prefix = "" } = {}) {
      return { objects: [...objects.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key, etag: objects.get(key).etag })), truncated: false };
    },
    ownerTimeZone: async () => ZONE,
    asks: [],
    async objectFacts(request) {
      store.asks.push(request);
      if (request.ask === "dates") return { served: true, dates: { created: CREATED, saved: SAVED, style: null, zone: ZONE } };
      if (request.ask !== "dateGaps") return null;
      return { served: true, gaps, next: null, style: null };
    },
    versionsAt,
  };
  return store;
}

test("the backfill adds the keys, created from the oldest version, and asks for missing keys only when on", async () => {
  // The row's clock says next year (a row moved in later than the note was written); the versions say when it was.
  const LATER = Date.now() + 365 * 24 * 3_600_000;
  const store = collabStore({ addDates: true, gaps: [{ path: "a.md", created: LATER, saved: SAVED }] });
  await store.put("a.md", "# A\n");
  const base = await readDocument(store, "a.md");
  // A second save, so the note's history holds a version older than its row's clock says.
  await replaceText(store, "a.md", { expectedEtag: base.etag, text: "# A\n\nMore.\n" });
  const page = await fillDatesPage(store);
  assert.equal(page.filled, 1);
  assert.equal(store.asks[0].missing, true);
  const text = (await readDocument(store, "a.md")).text;
  assert.match(text, /^---\ncreated: \S+\nmodified: 2026-11-09T21:34:00-06:00\n---\n# A\n\nMore\.\n$/);
  const created = Date.parse(/^created: (\S+)$/m.exec(text)[1]);
  assert.ok(created < LATER - 300 * 24 * 3_600_000, "created comes from the note's oldest version, not the row's later clock");

  const off = collabStore({ addDates: false, gaps: [{ path: "b.md", created: CREATED, saved: SAVED }] });
  await off.put("b.md", "# B\n");
  assert.equal((await fillDatesPage(off)).filled, 0);
  assert.equal(off.asks[0].missing, undefined);
  assert.equal((await readDocument(off, "b.md")).text, "# B\n");
});

test("a person's save gets the keys after the pause, once", async () => {
  const store = collabStore({ addDates: true });
  await store.put("n.md", "A\n");
  const base = await readDocument(store, "n.md");
  const saved = await replaceText(store, "n.md", { expectedEtag: base.etag, text: "AB\n" });
  assert.equal(await stampAfterQuiet(store, "n.md", saved, base.text, SAVED, { quietMs: 5 }), "stamped");
  const stamped = await readDocument(store, "n.md");
  assert.equal(stamped.text, "---\ncreated: 2026-03-14T09:05:09-05:00\nmodified: 2026-11-09T21:34:00-06:00\n---\nAB\n");
  // Nothing more to add on the next pause.
  assert.equal(stampAfterQuiet(store, "n.md", stamped, stamped.text, SAVED, { quietMs: 5 }), null);
});

test("the object names notes missing a key only when asked, and never pages", () => {
  const rows = [
    { path: "a.md", props: JSON.stringify({ properties: { title: "A" } }) },
    { path: "b.md", props: JSON.stringify({ properties: { created: "x", modified: "y" } }) },
    { path: "c.page.md", props: JSON.stringify({ properties: {} }) },
    { path: "d.md", props: JSON.stringify({ properties: { created: "" } }) },
    { path: "e.md", props: JSON.stringify({ properties: { created: "2026-12-09", modified: "2026-09-26" } }) },
  ];
  const byPath = new Map(rows.map((row) => [row.path, { path: row.path, key: row.path }]));
  const sql = {
    exec(query, ...binds) {
      if (/FROM ws_facts WHERE key = \?/.test(query)) return { toArray: () => [{ props: rows.find((row) => row.path === binds[0]).props }] };
      if (/SELECT created, uploaded, at FROM ws_rows/.test(query)) return { toArray: () => [{ created: CREATED, uploaded: SAVED, at: SAVED }] };
      return { toArray: () => [] };
    },
  };
  const asks = dateFactAsks({ sql, key: "r.key", notes: () => byPath, current: () => byPath, catchUp: () => true, parsed: () => true, stale: () => false, read: () => {} });
  const sees = () => true;
  assert.deepEqual(asks.dateGaps({}, sees).gaps.map((gap) => gap.path), ["d.md"]);
  assert.deepEqual(asks.dateGaps({ missing: true }, sees).gaps.map((gap) => gap.path), ["a.md", "d.md", "e.md"]);
});

test("read_note's header says created and modified in ISO, only with the flag on", async () => {
  const { dateHeaderLines } = await import("../src/notes/addedDates.js");
  const asks = [];
  const store = (addDates) => ({
    addDates,
    async objectFacts(request) {
      asks.push(request);
      return { served: true, dates: { created: SAVED, saved: NOW, style: null } };
    },
  });
  assert.equal(await dateHeaderLines(store(false), "a.md", "A\n"), "");
  assert.equal(asks.length, 0, "off asks the object nothing");
  assert.equal(await dateHeaderLines(store(true), "a.md", "A\n"), "\ncreated: 2026-11-10T03:34:00.000Z\nmodified: 2026-12-09T18:00:00.000Z");
  assert.equal(asks[0].clocksOnly, true);
  // The note's own created, from version history, wins when it is earlier than the row's clock.
  assert.equal(
    await dateHeaderLines(store(true), "a.md", "---\ncreated: 2026-03-14T09:05:09-05:00\n---\nA\n"),
    "\ncreated: 2026-03-14T14:05:09.000Z\nmodified: 2026-12-09T18:00:00.000Z",
  );
  // The note's own modified wins over the row's clock, which the backfill's own rewrite moved to now.
  assert.equal(
    await dateHeaderLines(store(true), "a.md", "---\ncreated: 2026-03-14T09:05:09-05:00\nmodified: 2026-11-26\n---\nA\n"),
    "\ncreated: 2026-03-14T14:05:09.000Z\nmodified: 2026-11-26T00:00:00.000Z",
  );
  const failing = { addDates: true, objectFacts: async () => { throw new Error("busy"); } };
  assert.equal(await dateHeaderLines(failing, "a.md", "A\n"), "");
});

test("with no first-save time anywhere, the backfill's created is the earliest time known of the note", async () => {
  // Bug Basher's QA (t_4s40): an old note with no row clock and no timed version got modified alone.
  const store = collabStore({ addDates: true, gaps: [{ path: "old.md", created: null, saved: SAVED }, { path: "upd.md", created: null, saved: SAVED }] });
  await store.put("old.md", "# Old\n");
  await store.put("upd.md", "---\nupdated: 2026-09-26\n---\nText.\n");
  assert.equal((await fillDatesPage(store)).filled, 2);
  assert.equal((await readDocument(store, "old.md")).text, "---\ncreated: 2026-11-09T21:34:00-06:00\nmodified: 2026-11-09T21:34:00-06:00\n---\n# Old\n");
  // Its own modified is earlier than the row's last save: created takes it, as written.
  assert.equal((await readDocument(store, "upd.md")).text, "---\nupdated: 2026-09-26\ncreated: 2026-09-26\n---\nText.\n");
});

test("created is never after modified: the earliest known time wins, and a later created is mended", async () => {
  const { createdNotAfterModified } = await import("../src/notes/addedDates.js");
  // History's only time is a stamp made today; the note says it was last changed in September.
  const store = collabStore({ addDates: true, gaps: [{ path: "a.md", created: null, saved: NOW }, { path: "b.md", created: null, saved: NOW }] });
  await store.put("a.md", "---\nmodified: 2026-09-26\n---\nA\n");
  const base = await readDocument(store, "a.md");
  await replaceText(store, "a.md", { expectedEtag: base.etag, text: "---\nmodified: 2026-09-26\n---\nA\n\n" });
  await store.put("b.md", "---\nmodified: 2026-09-26\ncreated: 2026-12-09\n---\nB\n");
  await fillDatesPage(store);
  assert.equal((await readDocument(store, "a.md")).text, "---\nmodified: 2026-09-26\ncreated: 2026-09-26\n---\nA\n\n");
  assert.equal((await readDocument(store, "b.md")).text, "---\nmodified: 2026-09-26\ncreated: 2026-09-26\n---\nB\n");
  // Left alone: created before modified, a page, a value that is not a date.
  for (const [path, text] of [["c.md", "---\ncreated: 2026-01-01\nmodified: 2026-09-26\n---\n"], ["c.page.md", "---\ncreated: 2026-12-09\nmodified: 2026-09-26\n---\n"], ["c.md", "---\ncreated: by hand\nmodified: 2026-09-26\n---\n"]]) {
    assert.equal(createdNotAfterModified(path, text), text);
  }
  assert.equal(createdNotAfterModified("c.md", "---\r\ndate created: \"2026-12-09\"\r\nupdated: 2026-09-26\r\n---\r\nC\r\n"), "---\r\ndate created: 2026-09-26\r\nupdated: 2026-09-26\r\n---\r\nC\r\n");
});
