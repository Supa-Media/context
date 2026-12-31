/**
 * SUPA-484, point 1: a create of a note outside the note-write route is absent-only, so a note that lands between the
 * read and the write is never written over. Where the store cannot guarantee an absent-only create, nothing is written
 * unconditionally: each caller refuses visibly so the next pass can retry (calendar and Gmail raise, forms lists the
 * form as not collecting, contact raises).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createFakeCalendarServer } from "./fakeCalendarServer.mjs";
import { syncCalendarAccount } from "../src/communications/calendar-sync.js";
import { writeDayPart } from "../src/communications/gmail/render.js";
import { writeContactDraft } from "../src/communications/contactLookup.js";
import { ensureFormResponseFiles } from "../src/tools/forms/responses.js";
import { withLogicalDelete } from "../src/store/logicalDelete.js";
import { withNoteCap } from "../src/store/noteCap.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { withTexRouting } from "../src/store/texRouting.js";
import { withServedTree } from "./servedTree.mjs";

/** A store that records each put's options and honours `onlyIf` the way the object does. `hidden` paths read as absent. */
function recordingStore(initial = {}, hidden = new Set(), capabilities = { conditionalWrite: true, conditionalCreate: true }) {
  const files = new Map(Object.entries(initial));
  const puts = [];
  let etagSeq = 0;
  return {
    files,
    puts,
    capabilities,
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

test("forms answers sheet: the create is absent-only, and refused where the store cannot create absent-only (source)", () => {
  const source = readFileSync(fileURLToPath(new URL("../src/tools/forms/responses.js", import.meta.url)), "utf8");
  assert.match(source, /store\?\.capabilities\?\.conditionalCreate !== true/);
  assert.match(source, /onlyIf: \{ absent: true \}/);
  assert.doesNotMatch(source, /conditionalCreate \? \{ onlyIf: \{ absent: true \} \} : \{\}/);
});

test("calendar: a store that cannot create absent-only refuses a new day note visibly and writes nothing", async () => {
  const store = recordingStore({}, new Set(), { conditionalWrite: true, conditionalCreate: false });
  const server = oneEventServer();
  await assert.rejects(
    syncCalendarAccount({ connection: calendarConnection(), store, fetchImpl: server.fetch, now: NOW }),
    (error) => error?.code === "no_conditional_create" && /refused:no_conditional_create/.test(error.message)
  );
  assert.deepEqual(store.puts, []);
  assert.equal(store.files.size, 0);
});

test("gmail day part: a store that cannot create absent-only refuses a new day part visibly and writes nothing", async () => {
  const store = recordingStore({}, new Set(), { conditionalWrite: true, conditionalCreate: false });
  await assert.rejects(
    writeDayPart(store, { path: "inbox/email/2026/09/2026-09-07.md", text: "a day" }),
    (error) => error?.code === "no_conditional_create" && /refused:no_conditional_create/.test(error.message)
  );
  assert.deepEqual(store.puts, []);
  assert.equal(store.files.size, 0);
});

test("contact page: a store that cannot create absent-only refuses a new page visibly and writes nothing", async () => {
  const base = recordingStore({}, new Set(), { conditionalWrite: true, conditionalCreate: false });
  base.list = async ({ prefix = "" } = {}) => ({
    objects: [...base.files.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key, etag: base.files.get(key).etag, size: base.files.get(key).text.length })),
    truncated: false,
  });
  const store = withServedTree(base);
  const draft = {
    name: "Claire",
    wroteTo: true,
    identifiers: [{ kind: "email", value: "claire@example.invalid" }],
    activity: [{ date: "2026-10-12", path: "inbox/email/me/2026/10/2026-10-12.md", anchor: "msg-0123456789abcdef", label: "hi", channel: "email" }],
    updatedAt: "2026-10-12T09:00:00.000Z",
  };
  await assert.rejects(
    writeContactDraft(store, draft, { remainingQuotaBytes: 1_000_000 }),
    (error) => /refused:no_conditional_create/.test(error.message)
  );
  assert.deepEqual(store.puts.filter((put) => put.path.startsWith("inbox/contacts/")), []);
  assert.equal([...store.files.keys()].some((key) => key.startsWith("inbox/contacts/")), false);
});

test("forms answers sheet: a store that cannot create absent-only lists the form as not collecting and writes nothing", async () => {
  const store = recordingStore({}, new Set(), { conditionalWrite: true, conditionalCreate: false });
  store.capabilities = { conditionalWrite: true, conditionalCreate: false };
  const formNote = [
    "# Serve",
    "",
    "```form",
    "id: serve",
    "responses: forms/serve/serve.csv",
    "layout: table",
    "submit: member",
    "fields:",
    "  - { name: name, type: line, max: 120, required: true }",
    "```",
    "",
  ].join("\n");
  const result = await ensureFormResponseFiles(store, "private", { folders: [], notes: [] }, new Map(), [{ config: { id: "serve", responses: "forms/serve/serve.csv", fields: [{ name: "name", type: "line", max: 120, required: true }], layout: "table", submit: "member" } }], "serve.md");
  assert.deepEqual(result.created, []);
  assert.equal(result.occupied.length, 1);
  assert.match(result.occupied[0], /cannot create a file absent-only/);
  assert.deepEqual(store.puts, []);
});

test("the wrapped store callers receive keeps its capabilities field", () => {
  const base = recordingStore();
  const rules = { etag: "r1", accessVersion: 1, folders: [], notes: [] };
  const wrapped = [
    withLogicalDelete(base),
    withNoteCap(base, 100, async () => 0),
    withPrivacyAuthority(base, { rules }),
    withTexRouting(base, { workspaceId: "ws_example", chats: [] }),
    withServedTree(base),
  ];
  for (const store of wrapped) {
    assert.equal(store.capabilities?.conditionalCreate, true);
    assert.equal(store.capabilities?.conditionalWrite, true);
  }
  const noCreate = recordingStore({}, new Set(), { conditionalWrite: true, conditionalCreate: false });
  for (const store of [withLogicalDelete(noCreate), withNoteCap(noCreate, 100, async () => 0), withPrivacyAuthority(noCreate, { rules })]) {
    assert.equal(store.capabilities?.conditionalCreate, false);
  }
});
