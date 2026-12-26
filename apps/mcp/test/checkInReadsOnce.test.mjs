// A check-in that looks each thing up once (flag `mcp.orient-check-once`, SUPA-322; `src/workspaceStore/readOnce.js`)
// answers what it answered before, in far fewer statements, and keeps nothing for the next one. Fake values only.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `running.delete(sql)` dropped from `readingOnce` → "keeps nothing" fails.
//  2. `kept.has(at)` made always false in `once` → "far fewer statements" fails.
//  3. `kind` left out of the key in `once` → "it holds only" fails.
//  4. `once: true` never sent by `botCheck.js` → "only with its flag" fails.
//  6. `readerOf` in `projectLadder.js` made to keep nothing → "projects nobody holds" fails.
//  7. `readers` there keyed by the bot, not its person → the same case fails.
//  5. `waited` and `worked` swapped, in `tripOf` or in `botCheck.js` → "waiting and work are not mixed up" fails.
import test from "node:test";
import assert from "node:assert/strict";
import mail from "../../../packages/shared/src/mail.cjs";
import { botCheckAnswer } from "../src/orient/botCheck.js";
import { objectFirstBots } from "../src/store/objectBots.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { commentPings } from "../src/workspaceStore/commentPings.js";
import { indexPositionLine } from "../src/workspaceStore/positionMail.js";
import { once, readingOnce } from "../src/workspaceStore/readOnce.js";
import { noCard } from "./cardRead.mjs";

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
  const WS = "ws_reads_once";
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
  const sent = [];
  const client = workspaceClient({ WORKSPACE_STORE: { idFromName: (name) => name, get: () => ({ fetch: (request) => object.fetch(request) }) } }, WS);
  const reading = { client: { ...client, botsCheck: async (fields) => (sent.push(fields), await client.botsCheck(fields)) }, home: "object", scope: "team", names: [], workspaceId: WS, userId: "acct-ada" };
  /** One check-in: the object's answer without its clock, and the statements it ran. */
  const check = async (bot, once, more = {}) => {
    seen = [];
    const { arrived, ...answer } = await client.botsCheck({ bot, once, scope: "team", groups: [], audience: "member", userId: "acct-ada", ...more });
    const statements = seen;
    seen = null;
    const forPeople = answer.forPeople?.map(({ seen: _seen, ...each }) => each);
    return { answer: { ...answer, previousAt: null, ...(forPeople ? { forPeople } : {}) }, arrived, statements };
  };
  return { raw, put, check, reading, sent };
}

test("the same answer, in far fewer statements", { skip }, async () => {
  const { check } = await office();
  for (const bot of BOTS) await check(bot, false);
  for (const work of [false, true]) {
    for (const bot of BOTS) {
      const before = await check(bot, false, { work });
      const after = await check(bot, true, { work });
      assert.deepEqual(after.answer, before.answer);
      assert.ok(before.answer.projects.length > 0, "the fixture gives it projects");
      // Was 0.75: a bot's own last 24 hours now looks each note up once without the flag too (`obligationLog.js`).
      // Was 0.8: the org chart read again without the flag is now one statement, not a dozen (`orgTables.js`).
      assert.ok(after.statements.length < before.statements.length * 0.85, `${bot}: ${after.statements.length} of ${before.statements.length}`);
      const lookups = after.statements.filter((query) => query.startsWith("SELECT * FROM ws_rows WHERE note_id = ? AND gone = 0 AND kind = 'file' ORDER BY"));
      assert.equal(new Set(lookups).size, lookups.length, "no note is looked up twice");
      assert.equal(after.statements.filter((query) => query.endsWith("\nws_decisions") && query.includes("pragma_table_info")).length, 1, "the chart is read once");
    }
  }
  const anvil = await check("anvil", true);
  assert.equal(anvil.answer.items.length, 16);
  assert.equal(anvil.answer.forPeople?.[0]?.asks.length, 8, "and the asks of the person it assists");
});

test("projects nobody holds cost one permission lookup a person, not one each", { skip }, async () => {
  // A fresh workspace each time: a chain read by an earlier check-in is kept (`projectStalls.js` `CHAIN_MS`).
  const lookups = async (count) => {
    const { put, check } = await office();
    for (let index = 0; index < count; index++) await put(`projects/free${index}/about.md`, `---\ntitle: F${index}\nstatus: backlog\nowner: forge\n---\n# F${index}`);
    const { answer, statements } = await check("forge", false);
    assert.equal(answer.projects.filter((project) => project.unassigned).length, count);
    return statements.filter((query) => query.startsWith("SELECT user_id FROM ws_comment_people WHERE handle = ?")).length;
  };
  const [none, one, many] = [await lookups(0), await lookups(1), await lookups(20)];
  assert.ok(one > none, "the first is judged against its owner's person");
  assert.equal(many, one);
});

test("a check-in writes nothing it reads once", { skip }, async () => {
  const { check } = await office();
  await check("anvil", false);
  const { statements } = await check("anvil", true);
  assert.deepEqual(statements.filter((query) => /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(query) && /\b(ws_rows|objects|ws_decisions|ws_seat_since)\b/.test(query.split(/\bWHERE\b/i)[0])), []);
});

test("it keeps nothing for the next check-in", { skip }, async () => {
  const { put, check } = await office();
  await check("anvil", true);
  await put("projects/p2/about.md", "---\ntitle: P2\nstatus: in progress\npriority: P0\nowner: anvil\nassignee: anvil\n---\n# P2");
  await put("organization/positions/seat-of-anvil/about.md", "---\nkind: bot\nactor: quill\npos: pos-3\nreports_to: pos-1\ntitle: Seat\n---\n# Seat");
  await put("inbox/mail/direct/moved.md", "# Mail\n", "inbox/mail/direct/pos-3--pos-2.md");
  const anvil = await check("anvil", true);
  assert.equal(anvil.answer.items.length, 0, "the position is quill's now");
  assert.equal(anvil.answer.projects.find((each) => each.path === "projects/p2/about.md").priority, "P0");
  assert.equal((await check("quill", true)).answer.items.length, 16);
  assert.ok((await check("forge", true)).answer.items.every((item) => item.note === "inbox/mail/direct/moved.md"), "a moved note is named where it is");
});

test("a reader is shown no more than before", { skip }, async () => {
  const { raw, check } = await office();
  raw.rows.putRules({ etag: "m.2", accessVersion: 2, folders: ["areas", "organization", "bots"].map((prefix) => ({ prefix, visibility: "team" })), notes: [] }, "member");
  const before = await check("anvil", false);
  const after = await check("anvil", true);
  assert.deepEqual(after.answer, before.answer);
  assert.deepEqual([after.answer.items, after.answer.projects], [[], undefined]);
});

test("it holds only while the code is running, a throw included", () => {
  const sql = {};
  let reads = 0;
  const read = () => once(sql, "row", "a", () => (reads += 1));
  assert.deepEqual([read(), read()], [1, 2]);
  assert.throws(() => readingOnce(sql, () => {
    assert.equal(once(sql, "path", "a", () => "another kind"), "another kind");
    assert.deepEqual([read(), read(), readingOnce(sql, read), once({}, "row", "a", () => "another object's")], [3, 3, 3, "another object's"]);
    throw new Error("stop");
  }), /stop/);
  assert.equal(read(), 4);
});

test("the gateway asks for it only with its flag, and times waiting apart from work", { skip }, async () => {
  const { reading, sent } = await office();
  const took = [];
  const phase = Object.assign((_name, run) => run(), { took: (name, ms) => took.push([name, ms]) });
  const run = async (flag) => (await botCheckAnswer({ ...(flag ? { orientCheckOnce: true } : {}), phase, treeFacts: noCard, objectBots: objectFirstBots(reading) }, "anvil", null, Date.now(), async () => [{ bot: "anvil", name: "anvil" }])).content[0].text;
  await run(false);
  const texts = [await run(false), await run(true)].map((text) => text.replace(/cursor: "\d+"/, "cursor").replace(/seen: \d+/g, "seen"));
  assert.equal(texts[1], texts[0]);
  assert.deepEqual(sent.map((fields) => fields.once), [undefined, undefined, true]);
  assert.deepEqual([...new Set(took.map(([name]) => name))], ["check_waited", "check_worked"]);
  assert.ok(took.every(([, ms]) => Number.isFinite(ms) && ms >= 0), JSON.stringify(took));
});

test("waiting and work are not mixed up, in either kind of check-in", async (t) => {
  let now = 1_000;
  t.mock.method(Date, "now", () => now);
  // Sent at 1000, begun by the object at 1300, back at 1800.
  const slow = (answer) => async () => ((now = 1_800), { served: true, ...answer, arrived: 1_300 });
  const check = { items: [], cursor: 1, previousAt: 900 };
  const client = { botsState: async () => null, botsCheck: slow(check), botsCheckIn: slow({ bot: "anvil", check }) };
  const objectBots = objectFirstBots({ client, home: "object", scope: "team", names: [], workspaceId: "ws_times", userId: "acct-ada" });
  const took = [];
  const phase = Object.assign((_name, run) => run(), { took: (name, ms) => took.push([name, ms]) });
  await botCheckAnswer({ phase, treeFacts: noCard, objectBots }, "anvil", null, now, async () => [{ bot: "anvil", name: "anvil" }]);
  assert.deepEqual(took, [["check_waited", 300], ["check_worked", 500]]);
  now = 1_000;
  assert.deepEqual((await objectBots.checkIn("anvil", { actor: { clientId: "c", grantId: "g", name: "@anvil" } })).answer.trip, { waited: 300, worked: 500 });
});
