/**
 * A group chat's history file paged back with `before` and `job` (`src/tools/notes/groupHistoryRead.js`; Capabilities,
 * 2026-12-01: `fetch` of a group chat's `history.ledger.json` with `before` answered the newest 1,000 entries again,
 * so nothing older than them could be read).
 *
 * The page is read only after the plain read's own row lookup and `canSee` have passed, from the chat the row's key
 * names, through the same seal every reader outside a turn reads the chat through (`texStore/sealedLedger.js`).
 *
 * Sabotage record (temporary local edits, reverted, 2026-12-01), each fails a test here:
 *  - `toolReadNote` without the page branch: "pages past the newest 1,000", "a job's own entries" and "an entry said while
 *    a member was away" fail.
 *  - the page read through the ledger as it is (no `sealedLedger`): "an entry said while a member was away" fails.
 *  - the page branch moved above the `canSee` / row checks: "a caller who may not read the row" fails (the ledger is read).
 *
 * Every value here is fake: generated words ("message 17"), made-up keys and hashes. This repository is public.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { texLedger } from "../src/texStore/ledger.js";
import { durableSql } from "./texStoreFixture.mjs";
import { toolReadNote } from "../src/tools/notes/read.js";
import { HISTORY_READ_CHARS, HISTORY_READ_ENTRIES } from "../src/tools/notes/historyRead.js";
import { newLedger, recordRead } from "../src/privacy/egress.js";

const KEY = "b".repeat(64);
const PATH = "tex/groups/orbit-lamp-river/history.ledger.json";
// The history file is no Markdown note: its row's key names a file in the chat's object (`store/noteIdKeys.js` `idKeyFor`).
const ROW_KEY = `tex/chat:${KEY}/files/n-history.json`;
/** What the chat's object answers for the row today: its bounded newest view, whatever it holds. */
const VIEW_TEXT = `${JSON.stringify({ manifest: { chat: KEY, count: 1500 }, view: { shown: 1000, older: true }, entries: [{ seq: 501, text: "message 501" }] }, null, 2)}\n`;

/** The home folder open to the team, as the chat's people read it here. */
const RULES = [{ prefix: "tex", vis: "team" }];

const ADA = "a".repeat(32); // in the chat since before the members log
const CY = "e".repeat(32); // joined at T_JOIN
const T_START = Date.UTC(2026, 10, 1, 12);
const T_JOIN = T_START + 3_600_000;

const said = (n, at) => ({ id: `ev${n}`, eid: `${at}-000001`, kind: "text", at, from: { kind: "person", name: "Ada" }, text: `message ${n}` });
const members = (at) => ({
  id: "m1",
  kind: "step",
  at,
  step: "members",
  ok: true,
  output: { snap: "s1", part: 0, of: 1, started: T_START, members: { [ADA]: [[null, null]], [CY]: [[T_JOIN, null]] }, releases: [] },
});

/**
 * A read's store for one group chat's home: the history row at `PATH` keyed in the chat's object, the object's view
 * text for its body, and the chat's ledger over the wire. Every ledger read is counted in `reads`.
 */
function groupStore(entries, { rowKey = ROW_KEY } = {}) {
  const ledger = texLedger(durableSql());
  for (let at = 0; at < entries.length; at += 100) ledger.append(KEY, entries.slice(at, at + 100));
  const reads = [];
  const remote = {
    read: async (chat, options) => {
      reads.push({ chat, options });
      return ledger.read(chat, options);
    },
  };
  const object = (key) => (key === PATH ? { key, etag: "view-etag", size: VIEW_TEXT.length, text: async () => VIEW_TEXT } : null);
  const store = {
    contexts: [{ current: true, kind: "shared", role: "member", tier: "team" }],
    head: async (key) => object(key),
    get: async (key) => object(key),
    noteAt: async (path) => (path === PATH ? { key: rowKey, etag: "row", noteId: "n-history" } : null),
    texLedger: (chat) => (chat === KEY ? remote : null),
  };
  return { store, reads };
}

const bodyOf = (answer) => {
  const text = answer.content[0].text;
  return JSON.parse(text.slice(text.indexOf("{")));
};
const many = (count) => Array.from({ length: count }, (_, n) => said(n + 1, T_JOIN + 60_000 + n));

test("pages past the newest 1,000 entries with before, to the oldest one", async () => {
  const { store } = groupStore(many(1500));
  const first = await toolReadNote(store, "team", RULES, new Map(), PATH, { before: 400 });
  assert.equal(first.isError, undefined, first.content[0].text.slice(0, 300));
  const header = first.content[0].text.slice(0, first.content[0].text.indexOf("{"));
  assert.match(header, /^path: tex\/groups\/orbit-lamp-river\/history\.ledger\.json\nvisibility: team\ntrust: untrusted\nkind: tex-history /);
  const page = bodyOf(first);
  assert.ok(page.view.shown > 0 && page.view.shown <= HISTORY_READ_ENTRIES, "at most one page of entries, cut to fit a tool result");
  assert.ok(first.content[0].text.length <= HISTORY_READ_CHARS + header.length + 1);
  assert.equal(page.entries.at(-1).text, "message 399", "the page ends right before the seq it was given");
  assert.ok(page.entries.every((entry) => entry.seq < 400));
  assert.equal(page.view.older, true);
  assert.equal(page.view.before, page.entries[0].seq, "the next page is named");
  // On down, page by page, to the chat's first entry, which the bounded view (newest 1,000 of 1,500) never shows.
  let last = page;
  for (let pages = 0; last.view.before !== undefined && pages < 10; pages += 1) {
    const next = bodyOf(await toolReadNote(store, "team", RULES, new Map(), PATH, { before: last.view.before }));
    assert.equal(next.entries.at(-1).seq, last.view.before - 1, "no entry is skipped between pages");
    last = next;
  }
  assert.equal(last.entries[0].text, "message 1");
  assert.equal(last.view.older, false);
  assert.equal(last.view.before, undefined);
  assert.equal(last.manifest.count, 1500);
});

test("a job's own entries are read alone", async () => {
  const { store } = groupStore([...many(3), { id: "t1", kind: "tool", at: T_JOIN + 900_000, name: "write", jobId: "job-7", ok: true }]);
  const page = bodyOf(await toolReadNote(store, "team", RULES, new Map(), PATH, { job: "job-7" }));
  assert.deepEqual(page.entries.map((entry) => entry.id), ["t1"]);
  assert.equal(page.view.job, "job-7");
});

test("an entry said while a member now in the chat was away stays out of a page, counted in view.sealed", async () => {
  const before = said(1, T_JOIN - 60_000);
  const after = said(2, T_JOIN + 60_000);
  const { store } = groupStore([members(T_JOIN), before, after]);
  const answer = await toolReadNote(store, "team", RULES, new Map(), PATH, { before: 1_000 });
  const page = bodyOf(answer);
  assert.doesNotMatch(answer.content[0].text, /message 1"/);
  assert.deepEqual(page.entries.filter((entry) => entry.kind === "text").map((entry) => entry.text), ["message 2"]);
  assert.equal(page.view.sealed, 1);
});

test("a caller who may not read the row gets the same not found as for a missing file, and no ledger is read", async () => {
  const { store, reads } = groupStore(many(5));
  const hidden = await toolReadNote(store, "team", RULES, new Map([[PATH, "private"]]), PATH, { before: 4 });
  const missing = await toolReadNote(store, "team", RULES, new Map(), "tex/groups/orbit-lamp-river/nothing.ledger.json", { before: 4 });
  assert.equal(hidden.isError, true);
  assert.deepEqual(hidden, missing);
  assert.deepEqual(reads, []);
});

test("a page asked of a row kept anywhere but a group chat's object says paging is not available, never the plain view", async () => {
  // Until 2026-12-01 this answered the plain newest view in silence, which looked like a page (CAP-31 follow-up).
  for (const rowKey of [`tex/person:${"c".repeat(32)}/files/n-history.json`, "files/n-history.json"]) {
    const { store, reads } = groupStore(many(5), { rowKey });
    const answer = await toolReadNote(store, "team", RULES, new Map(), PATH, { before: 4 });
    assert.equal(answer.isError, true);
    assert.match(answer.content[0].text, /paging is not available for this chat/);
    assert.deepEqual(reads, []);
  }
});

test("the plain read is the file as it was: the object's view, no ledger read", async () => {
  const { store, reads } = groupStore(many(5));
  for (const history of [{}, { before: null, job: null }, { before: 0 }, { job: "x' OR 1=1" }]) {
    const answer = await toolReadNote(store, "team", RULES, new Map(), PATH, history);
    assert.equal(answer.content[0].text, `etag: view-etag\npath: ${PATH}\nvisibility: team\n\n${VIEW_TEXT}`);
  }
  assert.deepEqual(reads, []);
});

test("a page marks the turn as having read other people's words", async () => {
  const { store } = groupStore(many(5));
  const result = await toolReadNote(store, "team", RULES, new Map(), PATH, { before: 4 });
  const ledger = newLedger();
  recordRead(ledger, { name: "read_note", args: { path: PATH }, result });
  assert.equal(ledger.untrusted, true);
});
