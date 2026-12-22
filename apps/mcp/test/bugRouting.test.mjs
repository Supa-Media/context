// Bug report routing, the gateway's half (`src/data/sync/bugRouting.js`): the sheet's reports leave as a reference and
// a filed time only, the object's lines land in the holder's own mailbox note, an answer sets the row's `answered`
// once, a line that could not be written is handed back, and a routing failure never fails the sync.
import assert from "node:assert/strict";
import { test } from "node:test";

import mail from "../../../packages/shared/src/texShared/mail.cjs";
import { routeBugReports } from "../src/data/sync/bugRouting.js";
import { parseSheet, serializeSheet } from "../src/sheets/csv.js";

const NOW = Date.parse("2026-12-04T12:00:00Z");
const FLAG = { CONTEXT_BUG_ROUTING: "on" };
const SHEET = "data/usage/bug-reports.csv";
const SHEET_KEY = "files/0199a000-0000-7000-8000-000000000001.csv";
const SENTINEL = "SENTINEL-row-values-9913";
const MAIL_PATH = "bots/owner/area-bot/mail/bug-routing.md";
const REF_A = "a".repeat(32);
const REF_B = "b".repeat(32);
const REF_C = "c".repeat(32);
const READER = { scope: "private", groups: [], audience: "member", userId: "u-owner" };

const COLUMNS = [
  { name: "reference", type: "text" },
  { name: "filed", type: "date" },
  { name: "person", type: "text" },
  { name: "channel", type: "text" },
  { name: "status", type: "text" },
  { name: "answered", type: "date" },
];

/** The sheet as the usage sync writes it, from plain rows. */
function sheetOf(rows) {
  return serializeSheet({ columns: COLUMNS, rows });
}

/**
 * A fake store as the sync's bucket reads it: `get` answers `{etag, text}` for a key, `put` honours `onlyIf` the way
 * the bucket does, and `failKeys` names keys whose put is refused (null, as a lost conditional write answers).
 */
function fakeStore(seed = {}) {
  const files = new Map(Object.entries(seed).map(([key, text]) => [key, { text, etag: "e0" }]));
  const puts = [];
  let seq = 0;
  const store = {
    actor: null,
    files,
    puts,
    failKeys: new Set(),
    async get(key) {
      const file = files.get(key);
      if (!file) return null;
      return { etag: file.etag, text: async () => file.text };
    },
    async put(key, text, opts = {}) {
      puts.push({ key, text, opts });
      const current = files.get(key);
      const onlyIf = opts.onlyIf ?? {};
      if (store.failKeys.has(key)) return null;
      if (onlyIf.absent === true && current) return null;
      if (typeof onlyIf.etagMatches === "string" && (!current || current.etag !== onlyIf.etagMatches)) return null;
      seq += 1;
      const etag = `v${seq}`;
      files.set(key, { text, etag });
      return { etag };
    },
  };
  return store;
}

/**
 * A fake workspace client: `rows.lookup` answers from `rows` (path → `{found, key, etag}`), `collab.create` records its
 * call and makes the note in `store` at its key, `write.wrote` records, `bugs.route` answers `plan` (or throws
 * `routeError`), and `bugs.failed` records.
 */
function fakeClient({ store, rows = new Map(), plan = { served: true, lines: [], answered: [] }, routeError = null }) {
  const calls = { lookup: [], create: [], wrote: [], route: [], failed: [] };
  const client = {
    calls,
    rows: {
      async lookup({ paths }) {
        calls.lookup.push(paths);
        return { rows: paths.map((path) => rows.get(path) ?? { found: false }) };
      },
    },
    collab: {
      async create(fields) {
        calls.create.push(fields);
        store.files.set(fields.key, { text: fields.text, etag: "e1" });
        return { served: true, etag: "e1", adopted: true };
      },
    },
    write: {
      async wrote(record) {
        calls.wrote.push(record);
        return {};
      },
    },
    bugs: {
      async route(body) {
        calls.route.push(body);
        if (routeError) throw routeError;
        return plan;
      },
      async failed(body) {
        calls.failed.push(body);
        return { served: true };
      },
    },
  };
  return client;
}

function routing(overrides = {}) {
  return { env: FLAG, workspaceId: "ws-test", armedBy: "u-owner", reader: READER, sheetPath: SHEET, sheetKey: SHEET_KEY, area: "area-bot", now: NOW, ...overrides };
}

function line(overrides = {}) {
  return {
    ref: REF_A,
    stage: "ask",
    path: MAIL_PATH,
    to: "area-bot",
    mailKind: "ask",
    replyTo: null,
    at: "2026-12-04T12:00:00.000Z",
    text: `[topic: Bug report ${REF_A.slice(0, 8)}] A bug report waits for your answer, due 2026-12-06T12:00:00.000Z. Report: ${SHEET}, reference ${REF_A}.`,
    ...overrides,
  };
}

const ROWS = [
  { reference: REF_A, filed: "2026-12-03T10:00:00Z", person: SENTINEL, channel: SENTINEL, status: SENTINEL, answered: "" },
  { reference: REF_B, filed: "2026-12-03T11:00:00Z", person: SENTINEL, channel: SENTINEL, status: SENTINEL, answered: "" },
];

test("flag off sends nothing", async () => {
  const store = fakeStore({ [SHEET_KEY]: sheetOf(ROWS) });
  const client = fakeClient({ store, plan: { served: true, lines: [line()], answered: [{ ref: REF_A, at: "2026-12-04T11:00:00Z" }] } });
  const result = await routeBugReports({ client, store, ...routing({ env: {} }) });
  assert.equal(result.outcome, "off");
  assert.equal(client.calls.route.length, 0);
  assert.equal(client.calls.create.length, 0);
  assert.equal(client.calls.failed.length, 0);
  assert.equal(store.puts.length, 0);
});

test("only the reference and filed time leave the sheet", async () => {
  const store = fakeStore({ [SHEET_KEY]: sheetOf(ROWS) });
  const client = fakeClient({ store, plan: { served: true, lines: [line()], answered: [] } });
  const result = await routeBugReports({ client, store, ...routing() });
  assert.equal(result.outcome, "ok");
  assert.equal(client.calls.route.length, 1);

  const sent = client.calls.route[0];
  assert.equal(sent.sheet, SHEET);
  assert.equal(sent.area, "area-bot");
  assert.deepEqual(sent.reports, [
    { ref: REF_A, filed: Date.parse("2026-12-03T10:00:00Z"), answered: false },
    { ref: REF_B, filed: Date.parse("2026-12-03T11:00:00Z"), answered: false },
  ]);
  for (const report of sent.reports) assert.deepEqual(Object.keys(report).sort(), ["answered", "filed", "ref"]);
  assert.equal(JSON.stringify(sent).includes(SENTINEL), false);

  // The sentinel is in the sheet's own cells, and in no write the gateway made.
  for (const put of store.puts) assert.equal(put.text.includes(SENTINEL), false, `put to ${put.key} carries a row value`);
  for (const create of client.calls.create) assert.equal(create.text.includes(SENTINEL), false);
});

test("the ask is appended to the holder's own mailbox note", async () => {
  const store = fakeStore({ [SHEET_KEY]: sheetOf(ROWS) });
  const client = fakeClient({ store, plan: { served: true, lines: [line()], answered: [] } });
  const result = await routeBugReports({ client, store, ...routing() });
  assert.equal(result.sent, 1);

  assert.equal(client.calls.create.length, 1);
  const created = client.calls.create[0];
  assert.equal(created.path, MAIL_PATH);
  assert.equal(created.tier, "team");
  assert.equal(created.workspaceId, "ws-test");
  assert.match(created.key, /^notes\/[0-9a-f-]{36}\.md$/);

  const put = store.puts.filter((entry) => entry.key === created.key).at(-1);
  assert.ok(put, "the mailbox note was written at its key");
  const events = mail.parseMail(put.text).events.filter((event) => event.kind === "mail");
  const ask = events.find((event) => event.from === "bug-routing");
  assert.ok(ask, "a mail line from bug-routing is in the note");
  assert.equal(ask.to, "area-bot");
  assert.equal(ask.mailKind, "ask");
  assert.equal(ask.at, "2026-12-04T12:00:00.000Z");
  assert.match(ask.text, new RegExp(REF_A));
});

test("an answer sets answered on the row", async () => {
  const seeded = [
    { reference: REF_A, filed: "2026-12-03T10:00:00Z", person: "p1", channel: "app", status: "open", answered: "" },
    { reference: REF_B, filed: "2026-12-03T11:00:00Z", person: "p2", channel: "tex", status: "open", answered: "2026-12-03T15:00:00Z" },
    { reference: REF_C, filed: "2026-12-03T12:00:00Z", person: "p3", channel: "app", status: "hold", answered: "" },
  ];
  const store = fakeStore({ [SHEET_KEY]: sheetOf(seeded) });
  const client = fakeClient({
    store,
    plan: { served: true, lines: [], answered: [{ ref: REF_A, at: "2026-12-04T11:00:00Z" }, { ref: REF_B, at: "2026-12-04T11:05:00Z" }] },
  });
  const result = await routeBugReports({ client, store, ...routing() });
  assert.equal(result.outcome, "ok");
  assert.equal(result.answered, 1);

  const sheetPut = store.puts.filter((entry) => entry.key === SHEET_KEY).at(-1);
  assert.ok(sheetPut, "the sheet was rewritten once");
  const after = parseSheet(sheetPut.text).rows;
  const before = parseSheet(sheetOf(seeded)).rows;
  const byRef = (rows, ref) => rows.find((row) => row.reference === ref);
  assert.equal(byRef(after, REF_A).answered, "2026-12-04T11:00:00Z");
  // A date already there is kept.
  assert.equal(byRef(after, REF_B).answered, "2026-12-03T15:00:00Z");
  // The row no answer names is unchanged, and so is every other cell.
  assert.deepEqual({ ...byRef(after, REF_C) }, { ...byRef(before, REF_C) });
  for (const column of COLUMNS) {
    if (column.name === "answered") continue;
    for (const ref of [REF_A, REF_B]) assert.equal(byRef(after, ref)[column.name], byRef(before, ref)[column.name]);
  }
  assert.equal(client.calls.wrote.length, 1);
});

test("a line that could not be written is handed back", async () => {
  const rows = new Map([[MAIL_PATH, { found: true, key: "notes/0199a000-0000-7000-8000-0000000000aa.md", etag: "e0" }]]);
  const store = fakeStore({
    [SHEET_KEY]: sheetOf(ROWS),
    "notes/0199a000-0000-7000-8000-0000000000aa.md": "# Mail\n",
  });
  store.failKeys.add("notes/0199a000-0000-7000-8000-0000000000aa.md");
  const client = fakeClient({ store, rows, plan: { served: true, lines: [line()], answered: [] } });
  const result = await routeBugReports({ client, store, ...routing() });
  assert.equal(result.outcome, "ok");
  assert.equal(result.sent, 0);
  assert.equal(result.failed, 1);
  assert.deepEqual(client.calls.failed, [{ lines: [{ ref: REF_A, stage: "ask" }] }]);
});

test("a routing failure never fails the sync", async () => {
  const store = fakeStore({ [SHEET_KEY]: sheetOf(ROWS) });
  const client = fakeClient({ store, routeError: new Error("object unreachable") });
  let result;
  await assert.doesNotReject(async () => {
    result = await routeBugReports({ client, store, ...routing() });
  });
  assert.equal(result.outcome, "not_served");
  assert.equal(client.calls.failed.length, 0);
});

test("a channel word leaves the sheet only when the owner listed it", async () => {
  const rows = ROWS.map((row, at) => ({ ...row, channel: at === 0 ? "tex" : SENTINEL }));
  const store = fakeStore({ [SHEET_KEY]: sheetOf(rows) });
  const client = fakeClient({ store, plan: { served: true, lines: [], answered: [] } });
  await routeBugReports({ client, store, ...routing(), channels: { tex: "Tex Worker" }, readers: ["Steve Jobs"] });
  const sent = client.calls.route[0];
  assert.equal(sent.reports[0].channel, "tex");
  assert.equal("channel" in sent.reports[1], false);
  assert.deepEqual(sent.channels, { tex: "Tex Worker" });
  assert.equal(JSON.stringify(sent).includes(SENTINEL), false);
});
