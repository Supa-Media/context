// A position's `actor:` as a link to its bot's card (SUPA-321, `docs/decisions/identity-and-access/position-actor-links.md`),
// over the real workspace object. A bot's folder is moved by each engine, the object's own (`ws.write.move`) and the
// control plane's push (`ws.apply`), and at every point before, during and after the link's rewrite the same bot holds
// the seat since the same time and is owed the mail sent to it.
//
// Sabotage, confirmed to fail here (2026-12-24): no `ws_actor_seen` ("a card that takes the old path", "trashed or moved
// out"); the etag alone as a text's version ("a card that takes the old path", its last line); no `ws_card_left` ("a second
// rename"); a mail name's claims not counted ("two cards with one mail name").
import assert from "node:assert/strict";
import test from "node:test";
import mail from "../../../packages/shared/src/mail.cjs";
import { positionsFromNotes } from "../src/organization/positionsFromNotes.js";
import { positionHolderBot } from "../src/workspaceStore/positionRoutines.js";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { orgChart, seatActorAt } from "../src/workspaceStore/orgChart.js";
import { renderAccess } from "../src/privacy/rowAccess.js";
import { withChatSeal } from "./helpers/chatSeal.mjs";
import { durableSqlite } from "./durableSqlite.mjs";

const workspaceId = "ws_links";
const SEAT = "organization/positions/builder/about.md";
const LEAD = "organization/positions/lead/about.md";
const CARD = "bots/ada/forge/about.md";
const MOVED = "bots/ada/forge-two/about.md";
const MAIL = "inbox/mail/direct/pos-1--pos-3.md";
const seatNote = (actor, title = "Builder") => `---\npos: pos-3\ntitle: ${title}\nkind: bot\nactor: ${actor}\nreports_to: lead\n---\n`;
const card = (name, mailName = name) => `---\nbot: ${name}\nkind: agent\nmail_name: ${mailName}\nbelongs_to: "@ada"\n---\n`;
const link = (path) => `"[[${path.replace(/\.md$/, "")}]]"`;

async function world(notes, { flag = "on" } = {}) {
  const { sql, transact } = durableSqlite();
  const state = {
    id: { toString: () => workspaceId },
    storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
    waitUntil: (promise) => promise.catch(() => {}),
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
  };
  const env = {
    CONTEXT_ORG_CORE: "on",
    CONTEXT_POSITION_ACTOR_LINKS: flag,
    GATEWAY_SECRET: "fixture-only-secret-not-for-deployment",
    WORKSPACE_STORE: { idFromName: (name) => name, get: () => ({ fetch: (request) => object.fetch(request) }) },
  };
  const object = new WorkspaceStore(state, env);
  const raw = object.ready();
  raw.rows.pinWorkspace(workspaceId);
  let at = 1;
  let next = 0;
  const rowIds = new Map();
  const folder = (path) => {
    if (path === "" || rowIds.has(path)) return;
    folder(path.split("/").slice(0, -1).join("/"));
    rowIds.set(path, `folder-${(next += 1)}`);
    raw.rows.put([{ id: rowIds.get(path), path, kind: "folder", at: (at += 1) }]);
  };
  /** Save a note's text: at `path`, or, for a note the test moved, wherever its row is. */
  async function save(path, body) {
    folder(path.split("/").slice(0, -1).join("/"));
    const held = raw.rows.list().rows.find((row) => row.path === path);
    const noteId = held?.noteId ?? `0199a000-0000-7000-8000-${String((next += 1)).padStart(12, "0")}`;
    const storageKey = `notes/${noteId}.md`;
    // Two saves in one millisecond are not something a person can do.
    await new Promise((resolve) => setTimeout(resolve, 2));
    // The row first: the mail watch reads a line when its bytes land, by the row they are for.
    const row = { ...(held ?? {}), id: held?.id ?? `row-${noteId}`, path, noteId, storageKey, etag: held?.etag ?? "new", uploaded: Date.now(), size: body.length, kind: "file" };
    if (!held) raw.rows.put([{ ...row, at: (at += 1) }]);
    const { etag } = await raw.objects.put(storageKey, body);
    raw.rows.put([{ ...row, etag, at: Math.max(held?.at ?? 0, (at += 1)) + 1 }]);
  }
  for (const [path, body] of Object.entries(notes)) await save(path, body);
  raw.rows.setHome("object");
  raw.rows.setEncryption("none");
  raw.rows.markBackfilled(1);
  const folders = ["bots", "organization", "inbox", "areas"].map((prefix) => ({ prefix, visibility: "team" }));
  for (const { prefix } of folders) folder(prefix);
  const set = { version: 5, rows: folders.map(({ prefix }) => ({ token: rowIds.get(prefix) ?? prefix, kind: "folder", path: prefix, base: "team", grantees: [] })), pending: [], accounts: false, sealsChats: false, moving: 0 };
  const accessRows = withChatSeal(set.rows.map((row) => ({ path: row.path, noteId: row.token, kind: row.kind, base: row.base, grantees: [] })));
  const rulesOf = (audience) => ({ accessVersion: 5, folders: renderAccess(accessRows, audience).rules.map((rule) => ({ prefix: rule.prefix, visibility: rule.vis })), notes: [] });
  const call = async (op, body) => {
    const response = await object.fetch(new Request("https://ws.test/call", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify({ workspaceId, ...body }) }));
    return response.json();
  };
  const applied = await call("ws.apply", { rows: [], removed: [], at: 1, rules: { member: rulesOf("member"), guest: rulesOf("guest") }, access: set });
  assert.equal(applied.access.kept, true, JSON.stringify(applied));
  const db = object.meter.sql;
  const client = workspaceClient(env, workspaceId);
  const seat = (now) => orgChart(db, now).seats.find((each) => each.id === "pos-3");
  return {
    raw,
    save,
    seat,
    db,
    remove: (path) => raw.rows.remove([raw.rows.list().rows.find((row) => row.path === path).id], Date.now() + 1e6),
    /** The object's own move. */
    object: async (from, to) => {
      const answer = await client.write.move({ from, to, scope: "team", groups: [], userId: null });
      assert.equal(answer.ok, true, JSON.stringify(answer));
    },
    /** The control plane's: the moved folder's row alone, as `objectRowsMirror.ts` pushes it. */
    push: async (from, to) => {
      const row = raw.rows.list().rows.find((each) => each.path === from);
      const answer = await call("ws.apply", { rows: [{ ...row, path: to, at: row.at + 1e6, objectAt: Number.MAX_SAFE_INTEGER }], removed: [], at: 1 });
      assert.equal(answer.kept, 1, JSON.stringify(answer));
    },
    /** An ask to the seat, written in the two positions' conversation. */
    ask: async (words) => {
      const row = raw.rows.list().rows.find((each) => each.path === MAIL);
      let text = row ? new TextDecoder().decode(raw.objects.get(row.storageKey).body) : "# Direct\n";
      const outcome = mail.appendMail(text, { from: "@lead", to: "role:pos-3", at: new Date().toISOString(), mailKind: "ask", text: words });
      assert.equal(outcome.error, undefined);
      for (const change of outcome.changes) text = text.slice(0, change.from) + change.insert + text.slice(change.to);
      await save(MAIL, text);
      await new Promise((resolve) => setTimeout(resolve, 5));
    },
    /** How many asks to the seat `bot` is owed, read as its check-in reads them. */
    owed: async (bot) => (await client.botsCheck({ bot, scope: "team" })).items.filter((item) => item.kind === "mail" && item.position === "pos-3").length,
  };
}

const NOTES = {
  [LEAD]: "---\npos: pos-1\ntitle: Lead\nkind: human\nactor: user-lead\n---\n",
  [SEAT]: seatNote(link(CARD)),
  [CARD]: card("forge"),
  "areas/infra/about.md": "---\ntitle: Infra\n---\n",
};

for (const engine of ["object", "push"]) {
  test(`a bot folder renamed by the ${engine === "object" ? "object" : "control plane"} keeps its seat, since when, and its mail`, async () => {
    const w = await world(NOTES);
    const same = (when, now) => assert.deepEqual([w.seat(now).actor, w.seat(now).since], ["forge", 100], when);
    same("before", 100);
    await w.ask("First request");
    await w[engine]("bots/ada/forge", "bots/ada/forge-two");
    same("moved, the link not rewritten yet", 200);
    await w.ask("Second request");
    assert.equal(await w.owed("forge"), 2, "the ask from before the move and the one sent during it");
    await w.save(SEAT, seatNote(link(MOVED)));
    same("the link rewritten", 300);
    await w.ask("Third request");
    assert.equal(await w.owed("forge"), 3);
  });

  test(`a card that takes the old path is never seated by the old link (${engine})`, async () => {
    const w = await world(NOTES);
    await w[engine]("bots/ada/forge", "bots/ada/forge-two");
    await w.save(CARD, card("other"));
    assert.equal(w.seat().actor, "forge");
    await w.ask("Private to the builder");
    assert.equal(await w.owed("other"), 0);
    assert.equal(await w.owed("forge"), 1);
    // Somebody then gives the seat to the new bot, in the words the note had before.
    await w.save(SEAT, seatNote(link(MOVED)));
    await w.save(SEAT, seatNote(link(CARD)));
    assert.equal(w.seat().actor, "other", "put back to its old words, the note means who is there now");
  });
}

test("a second rename before the first rewrite lands, and an edit to another line, still find the card", async () => {
  const w = await world(NOTES);
  await w.object("bots/ada/forge", "bots/ada/forge-two");
  await w.object("bots/ada/forge-two", "bots/ada/forge-three");
  assert.equal(w.seat().actor, "forge");
  await w.save(SEAT, seatNote(link(MOVED)));
  assert.equal(w.seat().actor, "forge", "the first rewrite names a path the card has left again");
  await w.save(SEAT, seatNote(link(CARD), "Second builder"));
  assert.equal(w.seat().actor, "forge", "an edit to the title while the link is stale");
  await w.save(CARD, card("other"));
  await w.save(SEAT, seatNote(link(CARD), "Builder again"));
  await w.remove(CARD);
  assert.equal(w.seat().actor, null, "the last card there is gone; the one before it does not come back");
});

test("a card trashed or moved out of the bots folder leaves the seat vacant, whoever takes its path", async () => {
  const w = await world({ ...NOTES, "archive/x.md": "x" });
  await w.push("bots/ada/forge", "archive/forge");
  assert.equal(w.seat().actor, null);
  await w.save(CARD, card("other"));
  assert.equal(w.seat().actor, null, "the note meant the card that went");
});

test("both link forms, quoted or not, and an old mail name, seat the bot; a person's id is left alone", async () => {
  const w = await world(NOTES);
  for (const actor of [link(CARD), "[[bots/ada/forge/about]]", `"[[bots/ada/forge/about|Forge]]"`, "[Forge](../../../bots/ada/forge/about.md)", "forge"]) {
    await w.save(SEAT, seatNote(actor));
    assert.equal(w.seat().actor, "forge", actor);
  }
  assert.equal(orgChart(w.db).seats.find((each) => each.id === "pos-1").actor, "user-lead");
});

test("a missing card, a note that is no bot's, two cards with one mail name and a link with more beside it seat nobody", async () => {
  const w = await world({ ...NOTES, "bots/ada/notes/about.md": "---\ntitle: Notes\n---\n" });
  for (const actor of [link("bots/ada/nobody/about.md"), link("bots/ada/notes/about.md"), `"[[bots/ada/forge/about]] and more"`, `"[[forge]]"`]) {
    await w.save(SEAT, seatNote(actor));
    assert.equal(w.seat().actor, null, actor);
  }
  await w.save(SEAT, seatNote(link(CARD)));
  assert.equal(w.seat().actor, "forge");
  await w.save("bots/bob/forge/about.md", card("forge"));
  assert.equal(w.seat().actor, null, "two cards with one mail name");
});

test("a position's routine goes to the bot its link names", async () => {
  const w = await world(NOTES);
  const props = JSON.stringify({ properties: { kind: "bot", actor: "[[bots/ada/forge/about]]", holder: "Somebody else" } });
  assert.equal(positionHolderBot(props, () => seatActorAt(w.db, SEAT)), "forge");
  assert.equal(positionHolderBot(props), null, "a link that names no bot is nobody's");
});

test("while the flag is off a link seats nobody, says so, and no move is noted", async () => {
  const w = await world(NOTES, { flag: "off" });
  assert.equal(w.seat().actor, null);
  assert.equal(w.raw.sql.exec("SELECT name FROM sqlite_master WHERE name IN ('ws_card_leaves', 'ws_actor_seen', 'ws_card_left')").toArray().length, 0);
  const { positions, issues, linkIssues } = positionsFromNotes([{ path: SEAT, properties: { pos: "pos-3", kind: "bot", actor: "[[bots/ada/forge/about]]" } }], [], true);
  assert.equal(positions[0].actor, null);
  assert.match(linkIssues.join(" "), /pos-3/);
  assert.deepEqual(issues, [], "one bad link never makes the whole chart untrusted");
});
