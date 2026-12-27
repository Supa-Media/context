/**
 * SUPA-484, point 1: a create of a note outside the note-write route is absent-only, so a note that lands between the
 * read and the write is never written over. Checked on the two callers that can be run here (calendar day notes and
 * Gmail day parts) with a store that records every put's options; the forms answers sheet is checked by reading its call,
 * since its create is made only where the store declares `conditionalCreate` (see the comment there).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createFakeCalendarServer } from "./fakeCalendarServer.mjs";
import { syncCalendarAccount } from "../src/communications/calendar-sync.js";
import { writeDayPart } from "../src/communications/gmail/render.js";

/** A store that records each put's options and honours `onlyIf` the way the object does. `hidden` paths read as absent. */
function recordingStore(initial = {}, hidden = new Set()) {
  const files = new Map(Object.entries(initial));
  const puts = [];
  let etagSeq = 0;
  return {
    files,
    puts,
    async get(path) {
      if (hidden.has(path) || !files.has(path)) return null;
      const entry = files.get(path);
      return { text: async () => entry.text, etag: entry.etag };
    },
    async put(path, text, options) {
      puts.push({ path, options });
      if (options?.onlyIf?.absent === true && files.has(path)) return null;
      if (options?.onlyIf?.etagMatches !== undefined && files.get(path)?.etag !== options.onlyIf.etagMatches) return null;
      etagSeq += 1;
      const etag = `e${etagSeq}`;
      files.set(path, { text, etag });
      return { etag };
    },
    async delete(path) {
      files.delete(path);
    },
    capabilities: { conditionalWrite: true, conditionalCreate: true },
  };
}

const NOW = "2026-09-07T12:00:00.000Z";

function calendarConnection() {
  return {
    workspaceId: "ws_a",
    account: "person@example.com",
    calendarId: "primary",
    timezone: "UTC",
    accessToken: "ya29.fake",
    syncToken: null,
    lastFullSyncDate: null,
    horizonDays: 14,
    eventCache: new Map(),
  };
}

function oneEventServer() {
  const server = createFakeCalendarServer();
  server.addEvent({ id: "e1", summary: "Standup", start: { dateTime: "2026-09-07T14:00:00.000Z" }, end: { dateTime: "2026-09-07T14:15:00.000Z" } });
  server.addEvent({ id: "e2", summary: "Planning", start: { dateTime: "2026-09-08T10:00:00.000Z" }, end: { dateTime: "2026-09-08T11:00:00.000Z" } });
  return server;
}

test("calendar: every day note that does not exist yet is created absent-only", async () => {
  const store = recordingStore();
  const server = oneEventServer();
  const result = await syncCalendarAccount({ connection: calendarConnection(), store, fetchImpl: server.fetch, now: NOW });
  const creates = store.puts.filter((put) => put.path.startsWith("inbox/calendar/"));
  assert.ok(creates.length >= 2, "the two days with events were written");
  for (const put of creates) assert.deepEqual(put.options, { onlyIf: { absent: true } }, `${put.path} is an absent-only create`);
  assert.ok(result.writes.length >= 2);
});

test("calendar: a day note that lands between the read and the write is not written over", async () => {
  const path = "inbox/calendar/2026/09/2026-09-08.md";
  const someoneElses = "someone else's note, written meanwhile";
  // The read does not see the note (it lands after the read), but the object does: the absent-only create is refused.
  const store = recordingStore({ [path]: { text: someoneElses, etag: "landed" } }, new Set([path]));
  const server = oneEventServer();
  const result = await syncCalendarAccount({ connection: calendarConnection(), store, fetchImpl: server.fetch, now: NOW });
  assert.equal(store.files.get(path).text, someoneElses, "the landed note is untouched");
  assert.equal(result.writes.some((write) => write.path === path), false, "the refused create is not reported as a write");
});

test("gmail day part: a new day part is created absent-only", async () => {
  const store = recordingStore();
  const out = await writeDayPart(store, { path: "inbox/email/2026/09/2026-09-07.md", text: "a day" });
  assert.equal(out.wrote, true);
  assert.deepEqual(store.puts[0].options, { onlyIf: { absent: true } });
});

test("gmail day part: when the create is refused, it re-reads and writes with the landed note's etag", async () => {
  const path = "inbox/email/2026/09/2026-09-07.md";
  // The first read does not see it; the create is refused because it is there; the second read sees it and writes over it
  // only with that note's etag, as an update.
  const store = recordingStore({ [path]: { text: "landed earlier", etag: "landed" } });
  let reads = 0;
  const realGet = store.get;
  store.get = async (p) => {
    reads += 1;
    if (reads === 1) return null;
    return realGet.call(store, p);
  };
  const out = await writeDayPart(store, { path, text: "a day" });
  assert.equal(out.wrote, true);
  assert.deepEqual(store.puts[0].options, { onlyIf: { absent: true } });
  assert.deepEqual(store.puts[1].options, { onlyIf: { etagMatches: "landed" } });
  assert.equal(store.files.get(path).text, "a day");
});

test("forms answers sheet: the create is absent-only where the store declares conditionalCreate (source)", () => {
  const source = readFileSync(fileURLToPath(new URL("../src/tools/forms/responses.js", import.meta.url)), "utf8");
  assert.match(source, /store\?\.capabilities\?\.conditionalCreate \? \{ onlyIf: \{ absent: true \} \} : \{\}/);
});
