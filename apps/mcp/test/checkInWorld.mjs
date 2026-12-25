// A made-up workspace two bots check into through the gateway's own check-in, with a wire that can lose calls.
// Shared by `oneTripLostAnswer.test.mjs` and `handoverToldAfter.test.mjs`. Fake values only.
import assert from "node:assert/strict";
import mail from "../../../packages/shared/src/mail.cjs";
import { botCheckAnswer } from "../src/orient/botCheck.js";
import { callToolForSession } from "../src/tools/session.js";
import { PRE_PARSED_RULES } from "../src/privacy/engine.js";
import { objectFirstBots } from "../src/store/objectBots.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { commentPings } from "../src/workspaceStore/commentPings.js";
import { indexPositionLine } from "../src/workspaceStore/positionMail.js";

export let durableSqlite = null;
try {
  await import("node:sqlite");
  ({ durableSqlite } = await import("./durableSqlite.mjs"));
} catch {
  durableSqlite = null;
}
export const skip = durableSqlite === null ? "node:sqlite is not in this Node" : false;

const ENV = { CONTEXT_MAIL_ROWS: "on", CONTEXT_UNIFIED_INBOX: "on", CONTEXT_ORG_CORE: "on", CONTEXT_POSITION_ACTOR_LINKS: "on", CONTEXT_POSITION_NUMBERS: "on" };
export const card = (bot, lines = "", owner = "@ada") => `---\nholder: ${bot}\nkind: agent\nbot: ${bot}\nbelongs_to: "${owner}"\n${lines}\n---\n# ${bot}`;
export const FORGE = "bots/ada/forge/about.md";
export const CHAT = "inbox/mail/direct/pos-3--pos-2.md";
let worlds = 0;

/** Ada's workspace: her assistant Forge (pos-2) and Anvil (pos-3), with `cards` in place of or beside Forge's card. */
export async function world({ cards = { [FORGE]: card("Forge") } } = {}) {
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
  /**
   * What the wire does: "answer" loses the one trip once the object has recorded it, "call" before it gets there,
   * "every" loses every check-in answer, "told" loses the call that marks notices told.
   */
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
            if ((op === "ws.bots.checkin" && lose === "call") || (op === "ws.bots.told" && lose === "told")) throw new Error("Network connection lost.");
            const answer = await object.fetch(request);
            if ((op === "ws.bots.checkin" && lose === "answer") || (op.startsWith("ws.bots.check") && lose === "every")) throw new Error("Network connection lost.");
            return answer;
          },
        }),
      },
    },
    WS,
  );
  const reading = { client, home: "object", scope: "team", names: [], workspaceId: WS, userId: "acct-ada" };
  /** One request from Ada's connection, as `botCheckAnswer` answers it; `full` stands for the full orient. */
  const checkIn = async ({ oneTrip = true, asked = "Forge", lost = null, held = false, formerNames = [], clientId = "claude", cut = false, hold = {}, timer = null, toldOnRead = false, failFull = false, session = null } = {}) => {
    const took = [];
    ops.length = 0;
    statements = 0;
    bodies.length = 0;
    lose = lost;
    const store = {
      get: async () => ({ etag: "m.1", [PRE_PARSED_RULES]: { rules: [], overrides: new Map() } }),
      ...(oneTrip ? { orientOneTripCheck: true } : {}),
      ...(held ? { orientHeldBinding: true } : {}),
      ...(cut ? { orientCheckOnce: true } : {}),
      ...(toldOnRead ? { orientToldOnRead: true } : {}),
      phase: Object.assign((_name, run) => run(), { took: timer ?? ((name, ms) => Number.isFinite(ms) && took.push(name)) }),
      actor: { name: "@ada", formerNames, workspaceId: WS, grantId: "g1", clientId },
      objectReading: reading,
      objectBots: objectFirstBots({ ...reading, log: () => {} }),
      treeFacts: async (request) => await client.facts({ ...request, scope: "team", groups: [], audience: "member" }),
    };
    // With `session`, the call comes in as a connected app's does: through the tool entry, its flags from that session.
    const result = session ? await callToolForSession({ name: "orient", arguments: { for: asked, check: true, ...hold } }, store, session) : await botCheckAnswer(store, asked, async (since) => {
      if (failFull) throw new Error("full orient failed");
      return { content: [{ type: "text", text: `FULL ORIENT since ${since === null ? "never" : "before"}` }] };
    }, Date.now(), undefined, hold);
    lose = null;
    return { text: result.content[0].text.replace(/cursor: "\d+"/, "cursor"), isError: result.isError === true, ops: [...ops], bodies: [...bodies], took, statements };
  };
  const handOver = (note = CHAT, thread = "t_paint") =>
    raw.sql.exec("INSERT INTO ws_bot_handovers (sender, from_bot, to_bot, note, note_key, thread, why, at) VALUES ('forge', 'anvil', 'quill', ?, ?, ?, 'offline', ?)", note, note, thread, Date.now());
  const bind = (bot, name) => client.mail.bind({ grantId: "g1", bot, name });
  const checks = () => raw.areaRoutines.inbox.checks().map((each) => each.bot);
  /** Whether each handover notice has been marked told. */
  const told = () => raw.sql.exec("SELECT told_at FROM ws_bot_handovers ORDER BY id").toArray().map((row) => row.told_at !== null);
  return { workspaceId: WS, raw, client, checkIn, handOver, bind, ask, checks, told };
}

/** Forge, bound, past its first check-in and past the one that tells it its seat is new. */
export async function settled(options) {
  const w = await world(options);
  await w.bind("forge", "Forge");
  assert.match((await w.checkIn()).text, /^FULL ORIENT since never/);
  await new Promise((resolve) => setTimeout(resolve, 5));
  await w.checkIn();
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.match((await w.checkIn()).text, /^Nothing new/);
  return w;
}
