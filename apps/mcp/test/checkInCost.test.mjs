// What a bot's check-in costs and how its time is counted (SUPA-322). Fake values only.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `readerOf` in `projectLadder.js` made to keep nothing → "projects nobody holds" fails.
//  2. `readers` there keyed by the bot, not its person → the same case fails.
//  3. `waited` and `worked` swapped, in `tripOf` or in `botCheck.js` → "waiting and work are not mixed up" fails.
//  4. The `try` around the timing in `orient/botCheck.js` dropped → "an error in the timing" fails.
import test from "node:test";
import assert from "node:assert/strict";
import mail from "../../../packages/shared/src/mail.cjs";
import { botCheckAnswer } from "../src/orient/botCheck.js";
import { objectFirstBots } from "../src/store/objectBots.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { commentPings } from "../src/workspaceStore/commentPings.js";
import { indexPositionLine } from "../src/workspaceStore/positionMail.js";
import { projectsOnHere } from "./helpers/projectsOn.mjs";
import { noCard } from "./cardRead.mjs";
import { settled } from "./checkInWorld.mjs";

let durableSqlite = null;
try {
  await import("node:sqlite");
  ({ durableSqlite } = await import("./durableSqlite.mjs"));
} catch {
  durableSqlite = null;
}
const skip = durableSqlite === null ? "node:sqlite is not in this Node" : false;

const BOTS = ["forge", "anvil", "quill"];
const env = { CONTEXT_MAIL_ROWS: "on", CONTEXT_UNIFIED_INBOX: "on", CONTEXT_ORG_CORE: "on", CONTEXT_POSITION_ACTOR_LINKS: "on", CONTEXT_POSITION_NUMBERS: "on", CONTEXT_PROJECT_INDEX: "serve" };

/** A workspace with three bots in positions, a person one of them assists, projects, and mail waiting between positions. */
async function office() {
  const WS = "ws_check_in_cost";
  const { sql: plain, transact } = durableSqlite();
  let seen = null;
  const sql = { exec: (query, ...binds) => (seen?.push([query, ...binds].join("\n")), plain.exec(query, ...binds)) };
  const state = {
    id: { toString: () => WS },
    storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
    waitUntil: (promise) => promise?.catch?.(() => {}),
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
  };
  const object = new WorkspaceStore(state, env);
  const raw = object.ready();
  projectsOnHere(raw.sql);
  raw.rows.pinWorkspace(WS);
  raw.rows.setHome("object");
  raw.rows.setEncryption("none");
  raw.rows.markBackfilled(1);
  raw.rows.putRules({ etag: "m.1", accessVersion: 1, folders: ["areas", "organization", "projects", "inbox", "bots"].map((prefix) => ({ prefix, visibility: "team" })), notes: [] }, "member");
  const folders = new Set();
  const ids = new Map();
  let at = 1;
  const put = async (path, body, id = path) => {
    path.split("/").slice(0, -1).forEach((_, index, parts) => {
      const folder = parts.slice(0, index + 1).join("/");
      if (!folders.has(folder)) raw.rows.put([{ id: `folder-${folders.add(folder).size}`, path: folder, kind: "folder", at: 1 }]);
    });
    if (!ids.has(id)) ids.set(id, `0199a000-0000-7000-8000-${String(ids.size + 1).padStart(12, "0")}`);
    const noteId = ids.get(id);
    const storageKey = `notes/${noteId}.md`;
    const row = { id: `row-${noteId}`, path, noteId, storageKey, uploaded: 1, size: body.length, kind: "file" };
    raw.rows.put([{ ...row, etag: "x", at: ++at }]);
    const { etag } = await raw.objects.put(storageKey, body);
    raw.rows.put([{ ...row, etag, at: ++at }]);
    return noteId;
  };
  await put("areas/about.md", "---\nrole: areas\n---\n# Areas");
  await put("areas/people/ada.md", "---\nkind: person\nhandle: \"@ada\"\ndelegate: anvil\n---\n# Ada");
  await put("organization/positions/lead/about.md", "---\nkind: human\nactor: acct-ada\npos: pos-1\ntitle: Lead\n---\n# Lead");
  for (const [index, bot] of BOTS.entries()) {
    await put(`organization/positions/seat-of-${bot}/about.md`, `---\nkind: bot\nactor: ${bot}\npos: pos-${index + 2}\nreports_to: pos-1\ntitle: Seat of ${bot}\n---\n# Seat`);
    await put(`bots/ada/${bot}/about.md`, `---\nholder: ${bot}\nkind: agent\nbot: ${bot}\nmail_name: ${bot}\nbelongs_to: "@ada"\n---\n# ${bot}`);
  }
  for (let index = 0; index < 12; index++) {
    await put(`projects/p${index}/about.md`, `---\ntitle: P${index}\nstatus: ${index % 4 ? "in progress" : "finished"}\npriority: P${index % 3}\nowner: ${BOTS[index % 3]}\nassignee: ${BOTS[(index + 1) % 3]}\n---\n# P${index}`);
  }
  commentPings(raw.sql).learn("@ada", "acct-ada");
  let clock = Date.now() - 86_400_000;
  for (const [from, to, seat] of [["forge", "pos-3", 2], ["quill", "pos-3", 4], ["anvil", "pos-2", 3], ["forge", "pos-1", 2]]) {
    const path = `inbox/mail/direct/pos-${seat}--${to}.md`;
    let text = "# Mail\n";
    await put(path, text);
    for (let index = 0; index < 8; index++) {
      const sent = mail.appendMail(text, { from, to: `role:${to}`, at: new Date((clock += 60_000)).toISOString(), mailKind: "ask", text: `[topic: Topic ${index}] About projects/p${index}/about.md` });
      assert.equal(sent.error, undefined);
      for (const change of sent.changes) text = text.slice(0, change.from) + change.insert + text.slice(change.to);
    }
    const noteId = await put(path, text);
    for (const line of mail.parseMail(text).events) indexPositionLine(raw.sql, raw.areaRoutines.bots, noteId, line, { orgCore: { hold: [] }, path });
  }
  const client = workspaceClient({ WORKSPACE_STORE: { idFromName: (name) => name, get: () => ({ fetch: (request) => object.fetch(request) }) } }, WS);
  const reading = { client, home: "object", scope: "team", names: [], workspaceId: WS, userId: "acct-ada" };
  /** One check-in: the object's answer, and the statements it ran. */
  const check = async (bot) => {
    seen = [];
    const answer = await client.botsCheck({ bot, scope: "team", groups: [], audience: "member", userId: "acct-ada" });
    const statements = seen;
    seen = null;
    return { answer, statements };
  };
  return { put, check, reading };
}

test("projects nobody holds cost one permission lookup a person, not one each", { skip }, async () => {
  // A fresh workspace each time: a chain read by an earlier check-in is kept (`projectStalls.js` `CHAIN_MS`).
  const lookups = async (count) => {
    const { put, check } = await office();
    for (let index = 0; index < count; index++) await put(`projects/free${index}/about.md`, `---\ntitle: F${index}\nstatus: backlog\nowner: forge\n---\n# F${index}`);
    const { answer, statements } = await check("forge");
    assert.equal(answer.projects.filter((project) => project.unassigned).length, count);
    return statements.filter((query) => query.startsWith("SELECT user_id FROM ws_comment_people WHERE handle = ?")).length;
  };
  const [none, one, many] = [await lookups(0), await lookups(1), await lookups(20)];
  assert.ok(one > none, "the first is judged against its owner's person");
  assert.equal(many, one);
});

test("the gateway times a check-in's waiting apart from its work", { skip }, async () => {
  const { reading } = await office();
  const took = [];
  const phase = Object.assign((_name, run) => run(), { took: (name, ms) => took.push([name, ms]) });
  await botCheckAnswer({ phase, treeFacts: noCard, objectBots: objectFirstBots(reading) }, "anvil", null, Date.now(), async () => [{ bot: "anvil", name: "anvil" }]);
  assert.deepEqual(took.map(([name]) => name), ["check_waited", "check_worked"]);
  assert.ok(took.every(([, ms]) => Number.isFinite(ms) && ms >= 0), JSON.stringify(took));
});

test("waiting and work are not mixed up, in a check-in", async (t) => {
  let now = 1_000;
  t.mock.method(Date, "now", () => now);
  // Sent at 1000, begun by the object at 1300, back at 1800.
  const slow = (answer) => async () => ((now = 1_800), { served: true, ...answer, arrived: 1_300 });
  const check = { items: [], cursor: 1, previousAt: 900 };
  const client = { botsState: async () => null, botsCheck: slow(check) };
  const objectBots = objectFirstBots({ client, home: "object", scope: "team", names: [], workspaceId: "ws_times", userId: "acct-ada" });
  const took = [];
  const phase = Object.assign((_name, run) => run(), { took: (name, ms) => took.push([name, ms]) });
  await botCheckAnswer({ phase, treeFacts: noCard, objectBots }, "anvil", null, now, async () => [{ bot: "anvil", name: "anvil" }]);
  assert.deepEqual(took, [["check_waited", 300], ["check_worked", 500]]);
});

// Bug Basher's review of context#1702.
test("an error in the timing loses neither the answer nor a waiting notice", { skip }, async () => {
  const w = await settled();
  w.handOver();
  let threw = 0;
  const timer = () => {
    threw += 1;
    throw new Error("the timer broke");
  };
  const told = await w.checkIn({ timer });
  assert.ok(threw > 0, "the timer was used");
  assert.match(told.text, /your ask in \S+ \(thread t_paint\) passed from anvil to quill/);
});

// SUPA-483. An app's `orient` is handed no flags, so the card must settle its check-in with no switch to read.
// Sabotage: put a `flagOn(options.session, …)` guard back in front of the card's answer → the count is 0.
test("a connected app's check-in is settled by the bot's card", { skip }, async () => {
  const w = await settled();
  let asked = 0;
  const botCard = w.raw.facts.botCard;
  w.raw.facts.botCard = (...args) => ((asked += 1), botCard(...args));
  const answer = await w.checkIn({ session: { scope: "team", workspaceId: w.workspaceId, userId: "acct-ada", grantId: "g1", clientId: "claude" } });
  assert.equal(answer.isError, false, answer.text);
  assert.equal(asked, 1, answer.ops.join(" "));
  assert.match(answer.text, /^Nothing new/);
});
