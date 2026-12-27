/**
 * Who may change a bot card's `daily_limit` (`workspaceStore/cardLimitCheck.js`, SUPA-367), held in the workspace object
 * for every save it runs (a whole note, a live edit, a new note) and in the gateway's `write_note`. Fake names only.
 */
import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import * as Y from "yjs";

import { readDocument } from "@context/collaboration";
import { R2Store } from "../src/store/r2.js";
import { withWorkspaceRouting } from "../src/store/workspaceRouting.js";
import { texObjects } from "../src/texStore/objects.js";
import { texBucket } from "../src/texStore/wire.js";
import { callTool } from "../src/tools/dispatch.js";
import { mailBots } from "../src/workspaceStore/mailBots.js";
import { mirrorOutbox } from "../src/workspaceStore/mirrorOutbox.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { card, helperOf, runOf, sessionOf, world as cardWorld } from "./texBotWorld.mjs";

const PATH = "bots/nora/ledger/about.md";
const NOTE_ID = "0199a000-0000-7000-8000-000000000001";
const KEY = `notes/${NOTE_ID}.md`;
const CARD = card({ daily_limit: "5" });
const RAISED = CARD.replace("daily_limit: 5", "daily_limit: 500");

const OWNER = { userId: "user_nora", grantId: "grant-nora", clientId: "client", name: "@nora" };
const as = (clientId, grantId = "grant-run") => ({ ...OWNER, clientId, grantId });
const THE_BOT = { run: as("context_bot_runner_ledger"), helper: as("context_bot_runner_ledger.helper"), bound: as("some-app", "grant-bound") };

/** Nora's bot card in an object-home workspace, and the routed store a request's actor is set on. */
async function object(text = CARD) {
  const { sql, transact } = durableSqlite();
  const store = { sql, transact, objects: texObjects(sql), rows: workspaceRows(sql), mirror: mirrorOutbox(sql), mirrorSoon: () => {} };
  store.rows.pinWorkspace("ws");
  store.rows.put([{ id: "row-1", noteId: NOTE_ID, path: PATH, kind: "file", at: 1, storageKey: KEY }]);
  store.rows.setHome("object");
  store.rows.markBackfilled(1);
  mailBots(sql).bind("grant-bound", { bot: "ledger", name: "Ledger" });
  const stub = { fetch: (request) => serveWorkspaceStore(store, request) };
  const ask = async (op, fields) => await (await stub.fetch(new Request(`https://tex-store.internal/${op}`, { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify({ ...fields, workspaceId: "ws" }) }))).json();
  const client = { bodies: new R2Store(texBucket(stub)), collab: { replace: (fields) => ask("ws.collab.replace", fields), commit: (fields) => ask("ws.collab.commit", fields), create: (fields) => ask("ws.create", fields) } };
  const other = durableSqlite().sql;
  const bucket = new R2Store(texBucket({ fetch: (request) => serveWorkspaceStore({ objects: texObjects(other), rows: workspaceRows(other) }, request) }));
  const routed = withWorkspaceRouting(bucket, { workspaceId: "ws", client, defer: (work) => void work.catch?.(() => {}), log: () => {}, known: { home: "object", backfilledAt: 1 } });
  await routed.put(KEY, text);
  const keyOf = (key) => (key === PATH ? KEY : key);
  const first = await readDocument({ capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: false }, noteIdAt: async (path) => (path === PATH ? NOTE_ID : null), get: (key, ...rest) => routed.get(keyOf(key), ...rest), head: (key, ...rest) => routed.head(keyOf(key), ...rest), put: (key, ...rest) => routed.put(keyOf(key), ...rest), delete: (key, ...rest) => routed.delete(keyOf(key), ...rest), list: (...rest) => routed.list(...rest) }, PATH);
  const held = async () => await (await client.bodies.get(KEY)).text();
  const save = async (actor, next) => {
    routed.actor = actor;
    return await routed.replaceInObject({ path: PATH, key: KEY, noteId: NOTE_ID, expectedEtag: first.etag, text: next });
  };
  return { routed, first, held, save };
}

test("a save in the object that raises the bot's own limit is refused for its run, its helper and a connection bound as it", async () => {
  const raises = {
    "a bigger number": RAISED,
    "the line taken away, for the default": CARD.replace("daily_limit: 5\n", ""),
    "a value that can't be read, for the default": CARD.replace("daily_limit: 5", "daily_limit: lots"),
    "a second line": CARD.replace("daily_limit: 5", "daily_limit: 5\ndaily_limit: 500"),
    "another mail name in the same save": RAISED.replace("mail_name: ledger", "mail_name: books"),
  };
  for (const [who, actor] of Object.entries(THE_BOT)) {
    for (const [how, next] of Object.entries(raises)) {
      const w = await object();
      assert.equal((await w.save(actor, next)).error?.code, "BOT_LIMIT_READ_ONLY", `${who}: ${how}`);
      assert.equal(await w.held(), CARD);
    }
  }
});

test("the owner raises it; the bot lowers it and edits the rest; another bot's card is not its own", async () => {
  for (const [actor, next] of [
    [OWNER, RAISED],
    [THE_BOT.run, CARD.replace("daily_limit: 5", "daily_limit: 3")],
    [THE_BOT.run, CARD.replace("Keeps the books.", "Keeps the books tidy.")],
    [as("context_bot_runner_tally"), RAISED],
  ]) {
    const w = await object();
    assert.equal((await w.save(actor, next)).error, undefined);
    assert.equal(await w.held(), next);
  }
});

test("a live edit is held to it, as whoever sent it", async () => {
  for (const [actor, code] of [[THE_BOT.run, "BOT_LIMIT_READ_ONLY"], [OWNER, undefined]]) {
    const { routed, first, held } = await object();
    const doc = new Y.Doc();
    Y.applyUpdate(doc, Buffer.from(first.update, "base64"));
    const before = Y.encodeStateVector(doc);
    const words = doc.getText("note");
    words.insert(words.toString().indexOf("daily_limit: 5") + "daily_limit: 5".length, "00");
    routed.actor = actor;
    const answer = await routed.commitInObject({ path: PATH, key: KEY, noteId: NOTE_ID, documentId: first.documentId, update: Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString("base64") });
    assert.equal(answer.error?.code, code);
    assert.equal(await held(), code ? CARD : RAISED);
  }
});

test("a new card of its own starts no higher than the default", async () => {
  const make = async (actor, text) => {
    const { routed } = await object();
    routed.actor = actor;
    const noteId = "0199a000-0000-7000-8000-000000000002";
    return await routed.createInObject({ path: "bots/nora/books/about.md", noteId, key: `notes/${noteId}.md`, text, tier: "team", at: 1 });
  };
  await assert.rejects(make(THE_BOT.run, RAISED), /can't raise its own daily_limit/);
  await assert.doesNotReject(make(THE_BOT.run, CARD));
  await assert.doesNotReject(make(OWNER, RAISED));
});

test("write_note says so to the bot's run, its helper and a bound connection, and saves for the owner", async () => {
  const bound = [{ bot: "ledger", name: "Ledger" }];
  for (const [session, bots, refused] of [[runOf("ledger"), [], true], [helperOf("ledger"), [], true], [sessionOf({ actorClientId: "some-app" }), bound, true], [sessionOf({ actorClientId: "client" }), [], false]]) {
    const w = await cardWorld({ notes: { [PATH]: CARD }, bots });
    const store = w.as(session);
    const { etag } = await store.get(PATH);
    const result = await callTool("write_note", { path: PATH, content: RAISED, expected_etag: etag }, store, "team", { session });
    const said = result.content.map((part) => part.text).join("\n");
    assert.equal(result.isError === true, refused, said);
    if (refused) assert.match(said, /can't raise its own daily_limit/);
    assert.equal((await w.read(PATH)).includes("daily_limit: 500"), !refused);
  }
});
