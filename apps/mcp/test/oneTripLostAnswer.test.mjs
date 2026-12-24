// A one-trip check-in whose answer is lost (flag `mcp.orient-one-trip-check`, SUPA-322; `src/workspaceStore/checkTries.js`),
// and what the one trip passes on: Bug Basher's review of context#1610 (2026-12-24), conditions A and B. Fake values only.
import test from "node:test";
import assert from "node:assert/strict";
import mail from "../../../packages/shared/src/mail.cjs";
import { botCheckAnswer } from "../src/orient/botCheck.js";
import { objectFirstBots } from "../src/store/objectBots.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { TRY_KEPT_MS, checkTry } from "../src/workspaceStore/checkTries.js";
import { commentPings } from "../src/workspaceStore/commentPings.js";
import { indexPositionLine } from "../src/workspaceStore/positionMail.js";

let durableSqlite = null;
try {
  await import("node:sqlite");
  ({ durableSqlite } = await import("./durableSqlite.mjs"));
} catch {
  durableSqlite = null;
}
const skip = durableSqlite === null ? "node:sqlite is not in this Node" : false;

const ENV = { CONTEXT_MAIL_ROWS: "on", CONTEXT_UNIFIED_INBOX: "on", CONTEXT_ORG_CORE: "on", CONTEXT_POSITION_ACTOR_LINKS: "on", CONTEXT_POSITION_NUMBERS: "on" };
const card = (bot, lines = "", owner = "@ada") => `---\nholder: ${bot}\nkind: agent\nbot: ${bot}\nbelongs_to: "${owner}"\n${lines}\n---\n# ${bot}`;
const FORGE = "bots/ada/forge/about.md";
const CHAT = "inbox/mail/direct/pos-3--pos-2.md";
let worlds = 0;

/** Ada's workspace: her assistant Forge (pos-2) and Anvil (pos-3), with `cards` in place of or beside Forge's card. */
async function world({ cards = { [FORGE]: card("Forge") } } = {}) {
  const WS = `ws_lost_answer_${(worlds += 1)}`;
  const { sql: plain, transact } = durableSqlite();
  let statements = 0;
  const sql = { exec: (query, ...binds) => ((statements += 1), plain.exec(query, ...binds)) };
  const state = {
    id: { toString: () => WS },
    storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
    waitUntil: (promise) => promise?.catch?.(() => {}),
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
  };
  const object = new WorkspaceStore(state, ENV);
  const raw = object.ready();
  raw.rows.pinWorkspace(WS);
  raw.rows.setHome("object");
  raw.rows.setEncryption("none");
  raw.rows.markBackfilled(1);
  raw.rows.putRules({ etag: "m.1", accessVersion: 1, folders: ["areas", "organization", "inbox", "bots"].map((prefix) => ({ prefix, visibility: "team" })), notes: [] }, "member");
  const folders = new Set();
  const ids = new Map();
  let at = 1;
  const put = async (path, body) => {
    path.split("/").slice(0, -1).forEach((_, index, parts) => {
      const folder = parts.slice(0, index + 1).join("/");
      if (!folders.has(folder)) raw.rows.put([{ id: `folder-${folders.add(folder).size}`, path: folder, kind: "folder", at: 1 }]);
    });
    if (!ids.has(path)) ids.set(path, `0199a000-0000-7000-8000-${String(ids.size + 1).padStart(12, "0")}`);
    const noteId = ids.get(path);
    const storageKey = `notes/${noteId}.md`;
    const row = { id: `row-${noteId}`, path, noteId, storageKey, size: body.length, kind: "file" };
    raw.rows.put([{ ...row, etag: "x", at: ++at }]);
    const { etag } = await raw.objects.put(storageKey, body);
    raw.rows.put([{ ...row, etag, at: ++at }]);
    return noteId;
  };
  await put("areas/people/ada.md", '---\nkind: person\nhandle: "@ada"\ndelegate: forge\n---\n# Ada');
  await put("organization/positions/lead/about.md", "---\nkind: human\nactor: acct-ada\npos: pos-1\ntitle: Lead\n---\n# Lead");
  for (const [bot, pos] of [["forge", 2], ["anvil", 3]]) await put(`organization/positions/seat-of-${bot}/about.md`, `---\nkind: bot\nactor: ${bot}\npos: pos-${pos}\nreports_to: pos-1\ntitle: Seat of ${bot}\n---\n# Seat`);
  for (const [path, body] of Object.entries({ "bots/ada/anvil/about.md": card("Anvil"), ...cards })) await put(path, body);
  commentPings(raw.sql).learn("@ada", "acct-ada");
  let clock = Date.now() - 3_600_000;
  /** Anvil's ask of the holder of `to`. */
  const ask = async (to, path) => {
    const made = mail.appendMail("# Mail\n", { from: "anvil", to: `role:${to}`, at: new Date((clock += 60_000)).toISOString(), mailKind: "ask", text: "[topic: Paint] Which blue?" });
    let text = "# Mail\n";
    for (const change of made.changes) text = text.slice(0, change.from) + change.insert + text.slice(change.to);
    const noteId = await put(path, text);
    for (const line of mail.parseMail(text).events) indexPositionLine(raw.sql, raw.areaRoutines.bots, noteId, line, { orgCore: { hold: [] }, path });
  };
  const ops = [];
  const bodies = [];
  /** What the wire does to the one trip: "answer" loses it once the object has recorded it, "call" before it gets there. */
  let lose = null;
  const client = workspaceClient(
    {
      WORKSPACE_STORE: {
        idFromName: (name) => name,
        get: () => ({
          async fetch(request) {
            const { op } = JSON.parse(decodeURIComponent(request.headers.get("x-tex-call")));
            ops.push(op);
            if (op.startsWith("ws.bots.check")) bodies.push(await request.clone().json());
            if (op === "ws.bots.checkin" && lose === "call") throw new Error("Network connection lost.");
            const answer = await object.fetch(request);
            if (op === "ws.bots.checkin" && lose === "answer") throw new Error("Network connection lost.");
            return answer;
          },
        }),
      },
    },
    WS,
  );
  const reading = { client, home: "object", scope: "team", names: [], workspaceId: WS, userId: "acct-ada" };
  /** One request from Ada's connection, as `botCheckAnswer` answers it; `full` stands for the full orient. */
  const checkIn = async ({ oneTrip = true, asked = "Forge", lost = null, held = false, formerNames = [], clientId = "claude", cut = false, hold = {}, timer = null } = {}) => {
    const took = [];
    ops.length = 0;
    statements = 0;
    bodies.length = 0;
    lose = lost;
    const store = {
      ...(oneTrip ? { orientOneTripCheck: true } : {}),
      ...(held ? { orientHeldBinding: true } : {}),
      ...(cut ? { orientCheckOnce: true } : {}),
      phase: Object.assign((_name, run) => run(), { took: timer ?? ((name, ms) => Number.isFinite(ms) && took.push(name)) }),
      actor: { name: "@ada", formerNames, workspaceId: WS, grantId: "g1", clientId },
      objectReading: reading,
      objectBots: objectFirstBots({ ...reading, log: () => {} }),
      treeFacts: async (request) => await client.facts({ ...request, scope: "team", groups: [], audience: "member" }),
    };
    const result = await botCheckAnswer(store, asked, async (since) => ({ content: [{ type: "text", text: `FULL ORIENT since ${since === null ? "never" : "before"}` }] }), Date.now(), undefined, hold);
    lose = null;
    return { text: result.content[0].text.replace(/cursor: "\d+"/, "cursor"), isError: result.isError === true, ops: [...ops], bodies: [...bodies], took, statements };
  };
  const handOver = (note = CHAT, thread = "t_paint") =>
    raw.sql.exec("INSERT INTO ws_bot_handovers (sender, from_bot, to_bot, note, note_key, thread, why, at) VALUES ('forge', 'anvil', 'quill', ?, ?, ?, 'offline', ?)", note, note, thread, Date.now());
  const bind = (bot, name) => client.mail.bind({ grantId: "g1", bot, name });
  const checks = () => raw.areaRoutines.inbox.checks().map((each) => each.bot);
  return { raw, client, checkIn, handOver, bind, ask, checks };
}

/** Forge, bound, past its first check-in and past the one that tells it its seat is new. */
async function settled(options) {
  const w = await world(options);
  await w.bind("forge", "Forge");
  assert.match((await w.checkIn()).text, /^FULL ORIENT since never/);
  await new Promise((resolve) => setTimeout(resolve, 5));
  await w.checkIn();
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.match((await w.checkIn()).text, /^Nothing new/);
  return w;
}

test("a handover notice is told on the second try when the first answer is lost, and only then", { skip }, async () => {
  const w = await settled();
  w.handOver();
  const told = await w.checkIn({ lost: "answer" });
  assert.deepEqual(told.ops.filter((op) => op.startsWith("ws.bots.check")), ["ws.bots.checkin", "ws.bots.check"]);
  assert.match(told.text, /your ask in \S+ \(thread t_paint\) passed from anvil to quill/);
  assert.match((await w.checkIn()).text, /^Nothing new/, "the next check-in is a new one");
  assert.doesNotMatch((await w.checkIn()).text, /passed from/);
});

test("a first check-in whose answer is lost still gets its full orient, as does one after a long gap", { skip }, async () => {
  const w = await world();
  await w.bind("forge", "Forge");
  assert.match((await w.checkIn({ lost: "answer" })).text, /^FULL ORIENT since never/);
  w.raw.sql.exec("UPDATE ws_bot_checks SET at = ? WHERE bot = 'forge'", Date.now() - 7 * 3_600_000);
  assert.match((await w.checkIn({ lost: "answer" })).text, /^FULL ORIENT since before/);
});

test("the second try says exactly what the lost one did", { skip }, async () => {
  const w = await settled();
  await w.ask("pos-2", CHAT);
  w.handOver();
  const call = { ...{ asked: "Forge", grantId: "g1", names: ["@ada"], fullAfterMs: 21_600_000 }, scope: "team", userId: "acct-ada", id: "try-0001" };
  const { check: lost } = await w.client.botsCheckIn(call);
  const again = await w.client.botsCheck({ bot: "forge", fullAfterMs: 21_600_000, scope: "team", userId: "acct-ada", id: "try-0001" });
  const still = ({ arrived: _arrived, ...answer }) => ({ ...answer, forPeople: undefined });
  assert.equal(lost.handovers.length, 1);
  assert.equal(typeof lost.previousAt, "number");
  assert.deepEqual(still(again), still(lost));
  for (const id of ["try-0002", undefined, "", "a b; --------", 7]) {
    const other = await w.client.botsCheck({ bot: "forge", scope: "team", userId: "acct-ada", ...(id === undefined ? {} : { id }) });
    assert.equal(other.handovers, undefined, `id ${id}: another check-in is not told again`);
  }
});

test("what a second try is told is judged for its reader, for that bot alone", { skip }, async () => {
  const w = await settled();
  w.handOver();
  const call = { fullAfterMs: null, scope: "team", id: "try-0001" };
  assert.equal((await w.client.botsCheck({ ...call, bot: "forge" })).handovers.length, 1);
  const anvil = await w.client.botsCheck({ ...call, bot: "anvil" });
  assert.deepEqual([anvil.handovers, anvil.previousAt], [undefined, null], "another bot's check-in with that id is its own");
  w.raw.rows.putRules({ etag: "m.2", accessVersion: 2, folders: [{ prefix: "inbox", visibility: "private" }], notes: [] }, "member");
  assert.equal((await w.client.botsCheck({ ...call, bot: "forge" })).handovers, undefined, "a note made private since is not named");
});

test("a try is kept for minutes, and a third one still knows the first", { skip }, () => {
  const { sql } = durableSqlite();
  const first = checkTry(sql, "forge", "try-0001", 1_000);
  assert.equal(first.first, null);
  first.start(500);
  first.told([4, 5]);
  const second = checkTry(sql, "forge", "try-0001", 2_000);
  assert.deepEqual(second.first, { previousAt: 500, told: [4, 5] });
  second.start(second.first.previousAt);
  second.told([]);
  assert.deepEqual(checkTry(sql, "forge", "try-0001", 3_000).first, { previousAt: 500, told: [4, 5] });
  assert.equal(checkTry(sql, "forge", "try-0001", 1_001 + TRY_KEPT_MS).first, null);
  assert.equal(checkTry(sql, "", "try-0001", 1), null);
});

test("a call that fails before it is recorded falls back to the same answer, for the bot it was", { skip }, async () => {
  const w = await settled();
  await w.ask("pos-2", CHAT);
  const plain = await w.checkIn({ oneTrip: false });
  assert.match(plain.text, /^1 new for Forge/);
  for (const lost of ["call", "answer"]) {
    const fallen = await w.checkIn({ lost });
    assert.deepEqual([fallen.text, fallen.isError], [plain.text, false], lost);
    assert.ok(fallen.ops.includes("ws.mail.bound") && fallen.ops.includes("ws.bots.check"), lost);
  }
});

test("after a failed call the binding is read afresh, though a kept one would still let it in", { skip }, async () => {
  const w = await settled();
  // The kept binding, a minute old at most (`mcp.orient-bound-held`), still says yes on the way without the one trip.
  assert.match((await w.checkIn({ oneTrip: false, held: true })).text, /^Nothing new/);
  await w.client.mail.unbind({ grantId: "g1" });
  assert.match((await w.checkIn({ oneTrip: false, held: true })).text, /^Nothing new/);
  const after = await w.checkIn({ held: true, lost: "call" });
  assert.match(after.text, /^FULL ORIENT since /);
  assert.ok(!after.ops.includes("ws.bots.check"), "not let in, so nothing is recorded");
});

test("a card kept under a former username refuses the bot in one trip too", { skip }, async () => {
  const old = "bots/ada-old/forge/about.md";
  for (const [lines, says] of [["mail_name: forge-ada", /not checked in: this connection is bound as forge/], ["mail_name: forge\nruns_on: cloudflare\ndirect_mail_since: 2026-12-01", /managed runner/]]) {
    const w = await world({ cards: { [old]: card("Forge", lines, "@ada-old") } });
    await w.bind("forge", "Forge");
    const told = [];
    for (const oneTrip of [false, true]) told.push(await w.checkIn({ oneTrip, formerNames: ["@ada-old"] }));
    assert.match(told[0].text, says);
    assert.equal(told[1].text, told[0].text);
    assert.deepEqual(w.checks(), []);
  }
});

test("where two bots on the connection share a name the object does not guess", { skip }, async () => {
  // Neither card is Ada's own, so only every card read together says which one "Forge" is.
  const w = await world({ cards: { "bots/ben/forge/about.md": card("Forge", "mail_name: forge-ben", "@ben") } });
  await w.bind("forge", "Forge");
  await w.bind("forge-ben", "Forge");
  assert.deepEqual(await w.client.botsCheckIn({ asked: "Forge", grantId: "g1", names: ["@ada"], scope: "team" }), { served: true });
  assert.deepEqual(w.checks(), []);
  const fallen = await w.checkIn();
  assert.ok(fallen.ops.includes("ws.mail.bound") && fallen.ops.includes("ws.bots.check"), "the gateway settles it, by its own rule");
});

test("the cursor, the work list and the reader's clearance reach the check", { skip }, async () => {
  const w = await settled();
  const { cursor } = await w.client.botsCheck({ bot: "forge", scope: "team", userId: "acct-ada" });
  await w.ask("pos-1", "inbox/mail/direct/pos-3--pos-1.md");
  w.raw.areaRoutines.inbox.add({ bot: "forge", noteId: null, note: "inbox/mail/direct/gone.md", kind: "mail", addressed: "one", ask: 1, from: "anvil", at: Date.now(), thread: "t_gone" });
  w.raw.areaRoutines.inbox.closeThread({ note: "inbox/mail/direct/gone.md" }, "t_gone", Date.now());
  const reader = { scope: "team", userId: "acct-ada", after: cursor };
  const trip = async (more) => (await w.client.botsCheckIn({ asked: "Forge", grantId: "g1", names: ["@ada"], ...reader, ...more })).check;
  assert.deepEqual((await trip()).missed.lines.map((line) => line.note), ["inbox/mail/direct/gone.md"], "what came and went since the cursor");
  assert.equal((await trip({ after: null })).missed, undefined);
  assert.deepEqual((await trip()).forPeople.map(({ person, asks }) => [person, asks.length]), [["@ada", 1]], "the asks of the person it assists");
  w.raw.areaRoutines.inbox.block("forge", { task: "a".repeat(24), version: "b".repeat(24), on: "ada", until: Date.now() + 3_600_000 }, Date.now());
  assert.equal((await trip({ work: true })).taskBlocks?.length, 1, "the work list's own rows");
  assert.equal((await trip()).taskBlocks, undefined);
  // And the gateway sends them.
  const sent = (await w.checkIn({ clientId: "context_bot_runner_forge", hold: { work: true, cursor: String(cursor) } })).bodies[0];
  assert.deepEqual([sent.after, sent.work, sent.clientId], [cursor, true, "context_bot_runner_forge"]);
});

test("a managed runner is known by its connection in one trip, and a check-in that waits takes its own trips", { skip }, async () => {
  const w = await world({ cards: { [FORGE]: card("Forge", "runs_on: cloudflare\ndirect_mail_since: 2026-12-01") } });
  await w.bind("forge", "Forge");
  const runner = await w.checkIn({ clientId: "context_bot_runner_forge" });
  assert.deepEqual(runner.ops.filter((op) => op.startsWith("ws.bots.check")), ["ws.bots.checkin"]);
  assert.deepEqual(w.checks(), ["forge"]);
  w.handOver();
  const waited = await w.checkIn({ clientId: "context_bot_runner_forge", hold: { wait: 0.01 } });
  assert.ok(!waited.ops.includes("ws.bots.checkin") && waited.ops.includes("ws.bots.check"));
});

test("with mcp.orient-check-once on too, the one trip gets the cut and the timing, and says the same", { skip }, async () => {
  const w = await settled();
  await w.ask("pos-2", CHAT);
  const plain = await w.checkIn();
  const both = await w.checkIn({ cut: true });
  assert.match(both.text, /^1 new for Forge:/);
  assert.equal(both.text, plain.text);
  assert.deepEqual([plain, both].map(({ ops, bodies }) => [ops.filter((op) => op.startsWith("ws.bots.check")), bodies.map((body) => body.once)]), [[["ws.bots.checkin"], [undefined]], [["ws.bots.checkin"], [true]]]);
  assert.ok(both.statements < plain.statements * 0.9, `the object looked things up once: ${both.statements} of ${plain.statements}`);
  assert.deepEqual([plain.took, both.took], [["check_waited", "check_worked"], ["check_waited", "check_worked"]]);
});

test("with both flags on, a lost answer still tells its handover notice once, on the second try", { skip }, async () => {
  const w = await settled();
  w.handOver();
  const told = await w.checkIn({ lost: "answer", cut: true });
  assert.deepEqual(told.bodies.map((body) => body.once), [true, true], "the second try gets the cut as well");
  assert.equal(told.bodies[0].id, told.bodies[1].id);
  assert.match(told.text, /your ask in \S+ \(thread t_paint\) passed from anvil to quill/);
  assert.match((await w.checkIn({ cut: true })).text, /^Nothing new/);
});

// Bug Basher's review of context#1702. Sabotage: drop the `try` around the timing in `orient/botCheck.js` → fails.
test("an error in the timing loses neither the answer nor a waiting notice, in either kind of check-in", { skip }, async () => {
  for (const oneTrip of [true, false]) {
    const w = await settled();
    w.handOver();
    let threw = 0;
    const timer = () => {
      threw += 1;
      throw new Error("the timer broke");
    };
    const told = await w.checkIn({ oneTrip, timer });
    assert.ok(threw > 0, "the timer was used");
    assert.match(told.text, /your ask in \S+ \(thread t_paint\) passed from anvil to quill/, `one trip ${oneTrip}`);
  }
});
