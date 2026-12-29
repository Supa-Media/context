/**
 * Opt-in structured note reads (SUPA-511; `docs/decisions/gateway-protocol/section-reads.md`): the note body is
 * returned separately from every display line, default output stays byte-identical, partial reads stay marked
 * partial, round-trip writes are byte-identical, and refusals are not wrapped.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { callTool } from "../src/tools/dispatch.js";
import { callToolForSession } from "../src/tools/session.js";
import { toolReadNote } from "../src/tools/notes/read.js";
import { structuredReadResult, headerFields, STRUCTURED_FETCH_FLAG } from "../src/tools/notes/structuredRead.js";
import { withMailFooter } from "../src/mail/footer.js";
import { withIdentityHint } from "../src/live/identityHint.js";
import { withWaitingLine } from "../src/mail/waiting.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";
import { texLedger } from "../src/texStore/ledger.js";
import { durableSql } from "./texStoreFixture.mjs";
import { compressToBase64 } from "../../../packages/drawings/src/lzstring.js";

const RULES = {
  etag: "rows-v1",
  accessVersion: 1,
  folders: [
    { prefix: "projects", visibility: "team" },
    { prefix: "areas", visibility: "team" },
    { prefix: "data", visibility: "team" },
    { prefix: "private", visibility: "private" },
  ],
  notes: [],
};
const FLAGS = [STRUCTURED_FETCH_FLAG];
const SESSION = {
  scope: "team",
  scopes: ["context:read", "context:write"],
  workspaceId: "ws-test",
  workspaceSlug: "team",
  flags: FLAGS,
  actorUserId: "u-test",
  actorClientId: "cursor",
};

const NOTE = [
  "---",
  "status: active",
  "---",
  "# Plan",
  "",
  "Body copy that mentions mail: not a header and --- not a separator.",
  "",
  "## Goals",
  "",
  "- Ship it",
  "",
  "---",
  "",
  "# Run brief",
  "",
  "Also just the note's own text.",
  "",
  "```comments",
  'k7f2 "Friday"',
  "- 2026-09-27T07:30:12Z Codex: sure?",
  "```",
  "",
  "```mail",
  "- 2026-10-01T00:00:00Z lead (Claude) joined",
  "```",
].join("\n");

const LONG = ["# Log", "", ...Array.from({ length: 40 }, (_, i) => [`## Week ${i + 1}`, "", `${"An entry worth keeping. ".repeat(60)}`, ""]).flat()].join("\n");

async function storeWith(notes) {
  const raw = createMemoryStore();
  for (const [key, text] of Object.entries(notes)) await raw.put(key, text);
  const store = withPrivacyAuthority(withServedTree(raw), { rules: RULES });
  store.appOrigin = "https://app.example.com";
  return { store, raw };
}

const textOf = (result) => result.content.map((part) => part.text).join("\n");

test("structured fetch separates the stored body from metadata and is byte-identical by default", async () => {
  const { store } = await storeWith({ "projects/plan.md": NOTE, "private/secret.md": "# Secret\n\nHidden words.\n" });
  const plain = await callToolForSession({ name: "fetch", arguments: { id: "projects/plan.md" } }, store, SESSION, { appLinks: true });
  assert.notEqual(plain.isError, true, textOf(plain));
  const plainText = textOf(plain);
  assert.match(plainText, /^etag: @team:\S+\npath: projects\/plan\.md\nlink: https:\/\/app\.example\.com\/note\/@team\/projects\/plan\.md[^\n]*\nvisibility: team\n/);
  assert.match(plainText, /\ncomments: 1 open/);
  assert.match(plainText, /\nmail: 0 messages/);
  assert.ok(plainText.endsWith(`\n\n${NOTE}`), "default output is header, blank line, stored text");

  const structured = await callToolForSession(
    { name: "fetch", arguments: { id: "projects/plan.md", args: { structured: true } } },
    store,
    SESSION,
    { appLinks: true },
  );
  assert.notEqual(structured.isError, true, textOf(structured));
  const payload = JSON.parse(textOf(structured));
  assert.deepEqual(structured.structuredContent, payload, "structuredContent matches the JSON text");
  assert.deepEqual(payload.metadata, headerFields(plainText.slice(0, plainText.indexOf("\n\n"))), "metadata equals the plain header");
  assert.equal(payload.body, NOTE, "body is the stored note text byte-for-byte");
  assert.equal(payload.partial, false);
  assert.equal(payload.display, undefined, "no display lines were appended");
  assert.doesNotMatch(payload.body, /^comments: |^mail: |^link: |^etag: /m, "display lines never leak into the body");

  // Default output stays byte-identical with the flag off, even if structured is asked for.
  const off = await callToolForSession(
    { name: "fetch", arguments: { id: "projects/plan.md", args: { structured: true } } },
    store,
    { ...SESSION, flags: [] },
    { appLinks: true },
  );
  assert.equal(textOf(off), plainText);

  // read_note accepts the same opt-in argument.
  const viaReadNote = await callToolForSession(
    { name: "read_note", arguments: { path: "projects/plan.md", structured: true } },
    store,
    SESSION,
    { appLinks: true },
  );
  assert.equal(JSON.parse(textOf(viaReadNote)).body, NOTE);
});

test("structured round-trip: writing the body back with its etag leaves the note byte-identical", async () => {
  const { store, raw } = await storeWith({ "projects/plan.md": NOTE });
  const structured = await callToolForSession(
    { name: "fetch", arguments: { id: "projects/plan.md", args: { structured: true } } },
    store,
    SESSION,
  );
  const payload = JSON.parse(textOf(structured));
  const written = await callToolForSession(
    { name: "write_note", arguments: { path: "projects/plan.md", content: payload.body, expected_etag: payload.metadata.etag } },
    store,
    SESSION,
  );
  assert.notEqual(written.isError, true, textOf(written));
  assert.equal(await (await raw.get("projects/plan.md")).text(), NOTE, "stored bytes unchanged");
});

test("denial parity: both fetch forms and write refuse a note the caller cannot see identically", async () => {
  const { store } = await storeWith({ "private/secret.md": "# Secret\n\nHidden words.\n" });
  const plainFetch = await callToolForSession({ name: "fetch", arguments: { id: "private/secret.md" } }, store, SESSION);
  const structuredFetch = await callToolForSession(
    { name: "fetch", arguments: { id: "private/secret.md", args: { structured: true } } },
    store,
    SESSION,
  );
  const plainRead = await callToolForSession({ name: "read_note", arguments: { path: "private/secret.md" } }, store, SESSION);
  const structuredRead = await callToolForSession(
    { name: "read_note", arguments: { path: "private/secret.md", structured: true } },
    store,
    SESSION,
  );
  const write = await callToolForSession(
    { name: "write_note", arguments: { path: "private/secret.md", content: "mine" } },
    store,
    SESSION,
  );
  const missingWrite = await callToolForSession(
    { name: "write_note", arguments: { path: "private/missing.md", content: "mine" } },
    store,
    SESSION,
  );
  for (const refused of [plainFetch, structuredFetch, plainRead, structuredRead]) {
    assert.equal(refused.isError, true);
    assert.equal(textOf(refused), "not found", "no structured wrapper around a refusal");
    assert.equal(refused.structuredContent, undefined);
  }
  assert.equal(write.isError, true);
  assert.equal(write.structuredContent, undefined);
  assert.equal(textOf(write), textOf(missingWrite), "a hidden destination is refused as a missing one");
});

test("a capped fetch is marked partial, never whole, and its etag stays a part etag", async () => {
  const { store } = await storeWith({ "projects/log.md": LONG });
  const structured = await callToolForSession(
    { name: "fetch", arguments: { id: "projects/log.md", args: { structured: true } } },
    store,
    SESSION,
  );
  const payload = JSON.parse(textOf(structured));
  assert.equal(payload.partial, true);
  assert.match(payload.metadata.etag, /;part$/);
  assert.match(payload.metadata.part, /^lines 1-\d+ of \d+; the note is ~/);
  assert.match(payload.metadata.more, /^lines: "\d+-\d+" reads on/);
  assert.match(payload.display.outline, /^L1-\d+ # Log/);
  assert.notEqual(payload.body, LONG);
  assert.ok(LONG.startsWith(payload.body), "body is the note's first part, a prefix of stored text");
  assert.ok(payload.body.length < LONG.length);

  // Saving that partial body as the whole note is refused, as any ;part etag is.
  const refused = await callToolForSession(
    { name: "write_note", arguments: { path: "projects/log.md", content: payload.body, expected_etag: payload.metadata.etag } },
    store,
    SESSION,
  );
  assert.equal(refused.isError, true);
  assert.match(textOf(refused), /only part of|refused/i);

  // full: true returns the whole note, partial false.
  const whole = await callToolForSession(
    { name: "fetch", arguments: { id: "projects/log.md", args: { structured: true, full: true } } },
    store,
    SESSION,
  );
  const full = JSON.parse(textOf(whole));
  assert.equal(full.partial, false);
  assert.equal(full.body, LONG);
});

test("section and outline structured reads are partial, with body separated from outline", async () => {
  const { store } = await storeWith({ "projects/plan.md": NOTE });
  const section = await callToolForSession(
    { name: "read_note", arguments: { path: "projects/plan.md", section: "Goals", structured: true } },
    store,
    SESSION,
  );
  const part = JSON.parse(textOf(section));
  assert.equal(part.partial, true);
  assert.match(part.metadata.etag, /;part#[0-9a-f]{8}$/);
  assert.match(part.metadata.part, /^section "Goals", lines \d+-\d+ of \d+$/);
  assert.match(part.body, /^## Goals\n\n- Ship it/);

  const outline = await callToolForSession(
    { name: "read_note", arguments: { path: "projects/plan.md", outline: true, structured: true } },
    store,
    SESSION,
  );
  const listing = JSON.parse(textOf(outline));
  assert.equal(listing.partial, true);
  assert.equal(listing.body, "");
  assert.match(listing.metadata.part, /^outline of \d+ lines$/);
  assert.match(listing.display.outline, /# Plan/);
  assert.match(listing.display.guidance, /Read one:/);
});

test("display lines are metadata, never body: sync, named-alike, mail footer, identity hint and waiting line", async () => {
  const { store } = await storeWith({
    "projects/plan.md": NOTE,
    "projects/plan-notes.md": "# Notes\n",
    "data/status/about.md": "---\nsource: url\n---\n# Status source\n",
    "projects/thread.md": [
      "# Thread",
      "",
      "```mail",
      "- 2026-10-01T06:00:00.000Z lead (Claude) joined",
      "- 2026-10-01T06:00:01.000Z builder (Codex) joined",
      "- 2026-10-01T06:01:00.000Z lead (Claude) to builder [ask]: Done?",
      "```",
    ].join("\n"),
  });
  store.actor = { workspaceId: "ws-test" };
  store.noteIdAt = async () => "0190a000-0000-7000-8000-0000000000a1";
  store.dataSyncStub = () => ({ fetch: async () => Response.json({ sources: [{ line: "Last synced: 2026-12-29 10:00 UTC · 2 rows" }] }) });

  // Sync line in the header of a source's about.md.
  const synced = await callTool("read_note", { path: "data/status/about.md" }, store, "team");
  const syncPayload = structuredReadResult(synced).structuredContent;
  const syncedText = textOf(synced);
  assert.match(syncedText, /\nsync: Last synced: 2026-12-29 10:00 UTC · 2 rows\n/);
  assert.equal(syncPayload.metadata.sync, "Last synced: 2026-12-29 10:00 UTC · 2 rows");
  assert.equal(syncPayload.body, "---\nsource: url\n---\n# Status source\n");

  // named_alike in the header (group client's dispatch option).
  const alike = await callTool("read_note", { path: "projects/plan.md" }, store, "team", { namedAlike: true });
  const alikePayload = structuredReadResult(alike).structuredContent;
  assert.equal(alikePayload.metadata.named_alike.includes("plan-notes.md"), true);
  assert.equal(alikePayload.body, NOTE);

  // Mail footer after the body.
  store.mail = {
    workspaceId: "ws-test",
    get: async (id) => (id === "mb1" ? { mailboxId: "mb1", workspaceId: "ws-test", path: "projects/thread.md", name: "builder", readThrough: null } : null),
  };
  const readBase = () => callTool("read_note", { path: "projects/plan.md" }, store, "team");
  const footered = await withMailFooter(await readBase(), { mailbox: "mb1" }, "read_note", {
    store,
    session: { scope: "team", flags: [] },
    targetStore: store,
    target: { scope: "team" },
  });
  assert.match(textOf(footered), /mail: 1 new for builder in projects\/thread\.md \(1 to you\), from lead\./);
  const footerPayload = structuredReadResult(footered).structuredContent;
  assert.match(footerPayload.display.mail_footer, /^mail: 1 new for builder /);
  assert.equal(footerPayload.body, NOTE);

  // Identity hint after the body.
  const hintStore = {
    actor: { workspaceId: "ws-id", grantId: "g-id", client: "Claude", name: "@nora" },
    objectReading: {
      home: "object",
      scope: "team",
      names: [],
      workspaceId: "ws-id",
      client: { mail: { bound: async () => ({ served: true, bots: [{ bot: "one", name: "One" }, { bot: "two", name: "Two" }] }) } },
    },
  };
  const hinted = await withIdentityHint(await readBase(), "read_note", { path: "projects/plan.md" }, hintStore);
  assert.match(textOf(hinted), /\nidentity: this connection is bound as several bots/);
  const hintPayload = structuredReadResult(hinted).structuredContent;
  assert.match(hintPayload.display.identity_hint, /^identity: this connection is bound as several bots/);
  assert.equal(hintPayload.body, NOTE);

  // Waiting line after the body.
  const waitStore = {
    actor: { workspaceId: "ws-wait", grantId: "g-wait", client: "Claude" },
    objectReading: {
      home: "object",
      scope: "team",
      names: [],
      workspaceId: "ws-wait",
      client: { mail: { bound: async () => ({ served: true, bots: [{ bot: "tex-worker", name: "Tex Worker" }] }) } },
    },
    objectMail: { waiting: async () => ({ count: 2, unread: 1 }) },
  };
  const waited = await withWaitingLine(await readBase(), "read_note", {}, waitStore);
  assert.match(textOf(waited), /mail: 2 waiting for tex-worker \(1 unread\)/);
  const waitPayload = structuredReadResult(waited).structuredContent;
  assert.match(waitPayload.display.waiting_line, /^mail: 2 waiting for tex-worker \(1 unread\)/);
  assert.equal(waitPayload.body, NOTE);
});

test("a routine brief is display metadata, not note text, and the default answer still carries it", async () => {
  const today = new Date().toISOString().slice(0, 10);
  const notes = {
    "areas/about.md": "---\nowner: \"@nora\"\ndelegate: Grok Bot\n---\n# Areas\n",
    "areas/finance/about.md": "---\nowner: Finance\nmodes: [Manager, Doer]\nmetrics: [Monthly cost · target under $600]\n---\n# Finance\n",
    "areas/finance/routines/daily/check.md": "---\nat: 9am, 3pm\nmode: Manager\n---\nCheck the spend.\n",
    "areas/finance/metrics.csv": `week:date,value:number\n${today},1\n`,
    "data/metrics/monthly-cost.md": "---\nmetric: Monthly cost\nformula: sum(costs/charges.usd)\nevery: month\nformat: $0.00\n---\n# Monthly cost\n",
    "data/costs/charges.csv": `date:date,usd:usd\n${today},120\n`,
  };
  const base = createMemoryStore();
  for (const [key, text] of Object.entries(notes)) await base.put(key, text);
  const store = withPrivacyAuthority(withServedTree(base), { rules: RULES });
  store.actor = { workspaceId: "ws-test", workspaceKind: "shared", role: "owner" };
  const served = store.treeFacts;
  store.treeFacts = async (request) =>
    request.ask === "jobs" ? { served: true, jobs: { areas: "areas", projects: "projects", data: "data" }, roots: ["areas", "projects", "data"] } : served(request);
  store.treeEntries = async () => (await base.list({})).objects;
  const path = "areas/finance/routines/daily/check.md";
  const plain = await callToolForSession({ name: "read_note", arguments: { path } }, store, SESSION);
  assert.match(textOf(plain), /Check the spend\.[\s\S]*# Run brief/);
  const structured = await callToolForSession({ name: "read_note", arguments: { path, structured: true } }, store, SESSION);
  const payload = JSON.parse(textOf(structured));
  assert.equal(payload.body, notes[path], "body is only the note");
  assert.match(payload.display.routine_brief, /# Run brief/);
  assert.doesNotMatch(payload.body, /# Run brief/);
});

test("a structured read of an unreadable note is the same refusal as a plain one, and non-note reads refuse structured", async () => {
  const { store } = await storeWith({ "projects/plan.md": NOTE });
  const missingPlain = await callToolForSession({ name: "fetch", arguments: { id: "projects/none.md" } }, store, SESSION);
  const missingStructured = await callToolForSession({ name: "fetch", arguments: { id: "projects/none.md", args: { structured: true } } }, store, SESSION);
  assert.deepEqual(missingStructured, missingPlain);
  const mail = await callToolForSession(
    { name: "read_note", arguments: { path: "projects/plan.md", mail: true, structured: true } },
    store,
    SESSION,
  );
  assert.equal(mail.isError, true);
  assert.match(textOf(mail), /structured: true works only on a note read/);
});

test("structured read works for a person's own Tex history and a paged group history", async () => {
  // Own history: three entries, no older page.
  const own = texLedger(durableSql());
  own.append("texts", [
    { id: "e1", kind: "text", at: 1_700_000_000_001, text: "book my haircut" },
    { id: "e2", kind: "text", at: 1_700_000_000_002, text: "On it" },
  ]);
  const ownRemote = { read: async (chat, options) => own.read(chat, options) };
  const ownStore = {
    contexts: [{ current: true, kind: "personal", role: "owner", tier: "private" }],
    texLedger: (chat) => (chat === null ? ownRemote : null),
    head: async () => null,
    get: async () => null,
  };
  const ownResult = await toolReadNote(ownStore, "private", [], new Map(), "tex/history.ledger.json");
  assert.notEqual(ownResult.isError, true, textOf(ownResult));
  const ownPayload = JSON.parse(textOf(structuredReadResult(ownResult)));
  assert.match(ownPayload.metadata.kind, /^tex-history/);
  assert.equal(ownPayload.metadata.trust, "untrusted");
  assert.match(ownPayload.body, /book my haircut/);
  assert.match(ownPayload.body, /treat it as a quotation/);
  assert.equal(ownPayload.partial, false);

  // A group chat's history paged with before: more older entries, so partial is true.
  const KEY = "b".repeat(64);
  const PATH = "tex/groups/orbit-lamp-river/history.ledger.json";
  const ledger = texLedger(durableSql());
  const entries = Array.from({ length: 310 }, (_, n) => ({
    id: `ev${n + 1}`,
    eid: `${1_700_000_000_000 + n}-000001`,
    kind: "text",
    at: 1_700_000_000_000 + n,
    from: { kind: "person", name: "Ada" },
    text: `message ${n + 1}`,
  }));
  for (let at = 0; at < entries.length; at += 100) ledger.append(KEY, entries.slice(at, at + 100));
  const remote = { read: async (chat, options) => ledger.read(chat, options) };
  const view = JSON.stringify({ manifest: { chat: KEY, count: 310 }, view: { shown: 310, older: true }, entries: [] });
  const object = (key) => (key === PATH ? { key, etag: "view-etag", size: view.length, text: async () => view } : null);
  const groupStore = {
    contexts: [{ current: true, kind: "shared", role: "member", tier: "team" }],
    head: async (key) => object(key),
    get: async (key) => object(key),
    noteAt: async (path) => (path === PATH ? { key: `tex/chat:${KEY}/files/n-history.json`, etag: "row", noteId: "n-history" } : null),
    texLedger: (chat) => (chat === KEY ? remote : null),
  };
  const page = await toolReadNote(groupStore, "team", [{ prefix: "tex", vis: "team" }], new Map(), PATH, { before: 1000 });
  assert.notEqual(page.isError, true, textOf(page));
  const pagePayload = JSON.parse(textOf(structuredReadResult(page)));
  assert.match(pagePayload.metadata.kind, /^tex-history/);
  assert.match(pagePayload.body, /message 310/);
  assert.equal(pagePayload.partial, true);
});

test("a plain group history read follows view.older for partial", async () => {
  const KEY = "d".repeat(64);
  const PATH = "tex/groups/orbit-lamp-river/history.ledger.json";
  const storeWithView = (view) => {
    const object = (key) => (key === PATH ? { key, etag: "view-etag", size: view.length, text: async () => view } : null);
    return {
      contexts: [{ current: true, kind: "shared", role: "member", tier: "team" }],
      head: async (key) => object(key),
      get: async (key) => object(key),
      noteAt: async (path) => (path === PATH ? { key: `tex/chat:${KEY}/files/n-history.json`, etag: "row", noteId: "n-history" } : null),
      texLedger: () => null,
    };
  };
  const olderView = JSON.stringify({ manifest: { chat: KEY, count: 1500 }, view: { shown: 1000, older: true, before: 501 }, entries: [] });
  const plain = await toolReadNote(storeWithView(olderView), "team", [{ prefix: "tex", vis: "team" }], new Map(), PATH);
  assert.notEqual(plain.isError, true, textOf(plain));
  const payload = JSON.parse(textOf(structuredReadResult(plain)));
  assert.equal(payload.metadata.kind, undefined, "the plain view keeps its default header unchanged");
  assert.equal(payload.partial, true);
  assert.equal(JSON.parse(payload.body).view.older, true);

  const wholeView = JSON.stringify({ manifest: { chat: KEY, count: 10 }, view: { shown: 10, older: false }, entries: [] });
  const whole = await toolReadNote(storeWithView(wholeView), "team", [{ prefix: "tex", vis: "team" }], new Map(), PATH);
  const wholePayload = JSON.parse(textOf(structuredReadResult(whole)));
  assert.equal(wholePayload.partial, false);
});

test("a group named_alike read keeps the fetch cap and is marked partial", async () => {
  const { store } = await storeWith({ "projects/log.md": LONG, "projects/log-notes.md": "# Notes\n" });
  const capped = await callTool("read_note", { path: "projects/log.md" }, store, "team", { namedAlike: true, fetchCap: true });
  const payload = structuredReadResult(capped).structuredContent;
  assert.equal(payload.partial, true);
  assert.notEqual(payload.body, LONG);
  assert.match(payload.metadata.part, /^lines 1-/);
  assert.match(payload.metadata.named_alike, /log-notes\.md/);
});

test("a structured drawing read keeps its description and caution display lines", async () => {
  const elements = [{ id: "labelA", type: "text", x: 0, y: 0, width: 140, height: 25, text: "Cassowary", fontSize: 20 }];
  const payload = compressToBase64(JSON.stringify({ type: "excalidraw", version: 2, source: "https://excalidraw.com", elements }));
  const drawing = [
    "---",
    "excalidraw-plugin: parsed",
    "tags: [excalidraw]",
    "---",
    "",
    "# Excalidraw Data",
    "",
    "## Text Elements",
    "Cassowary ^labelA",
    "",
    "%%",
    "## Drawing",
    "```compressed-json",
    payload.match(/.{1,64}/g).join("\n"),
    "```",
    "%%",
    "",
  ].join("\n");
  const { store } = await storeWith({ "projects/plan.excalidraw.md": drawing });
  const structured = await callToolForSession(
    { name: "read_note", arguments: { path: "projects/plan.excalidraw.md", structured: true } },
    store,
    SESSION,
  );
  assert.notEqual(structured.isError, true, textOf(structured));
  const read = JSON.parse(textOf(structured));
  assert.equal(read.metadata.kind, "drawing");
  assert.equal(read.body, "");
  assert.equal(read.partial, true);
  assert.match(read.display.drawing, /Cassowary/);
  assert.match(read.display.guidance, /write_note will not overwrite it with text/);
});
