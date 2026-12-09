/**
 * A routed bug ask is written through its mailbox note's editing history in the workspace object
 * (`src/data/sync/bugRouting.js` `appendInObject`), so it is in the note's mail, a reply threads under it, and the next
 * run marks its row answered. 2026-12-08: asks put under a note as bytes alone were indexed for orient but missing from
 * the note's mail, a reply naming them was refused, and the next save through the history dropped them.
 *
 * Sabotage record (temporary local edits, reverted):
 * 1. `appendInObject` returning null (the bytes path): "a routed ask can be answered in its note" fails, the ask
 *    missing from the history's text.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import mail from "../../../packages/shared/src/mail.cjs";
import { skip, world } from "./dataSyncWorld.mjs";
import { R2Store } from "../src/store/r2.js";
import { parseSheet, serializeSheet } from "../src/sheets/csv.js";
import { routeBugReports } from "../src/data/sync/bugRouting.js";
import { bugRoutes } from "../src/workspaceStore/bugRoutes.js";
import { workspaceClient } from "../src/workspaceStore/api.js";

const REF = "a".repeat(32);
const SHEET = "data/usage/bug-reports.csv";
const SHEET_KEY = "files/0199a000-0000-7000-8000-000000000077.csv";
const MAILBOX = "bots/steve-jobs/mail/bug-routing.md";
const MAILBOX_ID = "0199a000-0000-7000-8000-000000000078";
const COLUMNS = ["reference", "filed", "person", "channel", "status", "answered"].map((name) => ({ name, type: name === "filed" || name === "answered" ? "date" : "text" }));
const slug = (name) => name.toLowerCase().replace(/ /g, "-");

async function routingWorld() {
  const w = await world();
  w.env.CONTEXT_BUG_ROUTING = "on";
  const who = w.alice;
  const object = who.object.store;
  let clock = Date.parse("2026-12-08T12:00:00Z");
  object.bugRoutes = bugRoutes(object.sql, {
    env: w.env,
    facts: object.facts,
    bots: { cardOf: (holder) => ({ folder: `bots/${slug(holder)}` }), mailOf: (holder) => slug(holder) },
    rows: object.rows,
    objects: object.objects,
    areasRoot: () => "areas",
    now: () => clock,
  });
  object.rows.put([
    { id: "f-bugs", path: SHEET, kind: "file", at: 10, storageKey: SHEET_KEY, noteId: "0199a000-0000-7000-8000-000000000077", etag: "e-bugs" },
    { id: "f-box", path: MAILBOX, kind: "file", at: 11, storageKey: `notes/${MAILBOX_ID}.md`, noteId: MAILBOX_ID, etag: "e-box" },
  ]);
  // The holder's mailbox already has an editing history, as one does once its holder has replied in it.
  await object.objects.put(`notes/${MAILBOX_ID}.md`, "# Mail from bug routing\n");
  const client = workspaceClient(w.env, who.pwid);
  const store = new R2Store(w.buckets.get(who.pwid));
  const filed = new Date(clock - 3_600_000).toISOString().replace(/\.\d{3}Z$/, "Z");
  await who.bucket.put(SHEET_KEY, serializeSheet({ columns: COLUMNS, rows: [{ reference: REF, filed, person: "p", channel: "app", status: "open", answered: "" }] }));
  const doc = async () => (await client.collab.read({ path: MAILBOX, key: `notes/${MAILBOX_ID}.md`, noteId: MAILBOX_ID, start: true })).collaboration;
  assert.equal(typeof (await doc())?.etag, "string", "the mailbox's history is started");
  const reader = { scope: "private", groups: [], audience: "member", userId: who.user };
  const run = async () => await routeBugReports({ env: w.env, client, store, workspaceId: who.pwid, armedBy: who.user, reader, sheetPath: SHEET, sheetKey: SHEET_KEY, area: null, now: clock });
  return { w, client, doc, run, tick: (ms) => (clock += ms), row: async () => parseSheet(await (await who.bucket.get(SHEET_KEY)).text()).rows[0] };
}

test("a routed ask can be answered in its note, and the answer marks its row", { skip }, async () => {
  const r = await routingWorld();
  const first = await r.run();
  assert.equal(first.outcome, "ok", JSON.stringify(first));
  assert.ok(first.sent >= 1, JSON.stringify(first));

  // The ask is in the note's mail as its history reads it, not only in the bytes.
  const before = await r.doc();
  const ask = mail.parseMail(before.text).events.find((event) => event.kind === "mail" && event.from === "bug-routing" && event.mailKind === "ask");
  assert.ok(ask, before.text);
  assert.match(ask.text, new RegExp(REF));

  // The holder replies in its thread, saved through the history as a mail send is.
  const reply = mail.appendMail(before.text, { at: new Date(Date.parse(ask.at) + 60_000).toISOString(), from: "steve-jobs", app: "Context", to: "everyone", mailKind: "note", text: "Answered: fixed.", replyTo: ask.at });
  assert.equal(reply.error, undefined);
  const text = reply.changes.reduceRight((acc, change) => acc.slice(0, change.from) + change.insert + acc.slice(change.to), before.text);
  const saved = await r.client.collab.replace({ path: MAILBOX, key: `notes/${MAILBOX_ID}.md`, noteId: MAILBOX_ID, expectedEtag: before.etag, text });
  assert.equal(saved.served, true, JSON.stringify(saved));
  const threaded = mail.parseMail((await r.doc()).text).events.filter((event) => event.kind === "mail");
  assert.equal(threaded.find((event) => event.from === "steve-jobs").thread, threaded.find((event) => event.at === ask.at).thread, "the reply is in the ask's thread");

  r.tick(3_600_000);
  const second = await r.run();
  assert.equal(second.answered, 1, JSON.stringify(second));
  assert.notEqual((await r.row()).answered, "", "the row is marked answered");
});
