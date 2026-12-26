// The workspace, cards and ways in that `checkInCard.test.mjs` and `checkInCardNames.test.mjs` share. Fake values only.
import assert from "node:assert/strict";
import { boundBotsOf } from "../../src/mail/boundBot.js";
import { botCheckAnswer, recordCheckInSince } from "../../src/orient/botCheck.js";
import { objectFirstBots } from "../../src/store/objectBots.js";
import { objectFirstFacts } from "../../src/store/objectLookup.js";
import { workspaceClient } from "../../src/workspaceStore/api.js";
import { WorkspaceStore } from "../../src/workspaceStore.js";

let durableSqlite = null;
try {
  await import("node:sqlite");
  ({ durableSqlite } = await import("../durableSqlite.mjs"));
} catch {
  durableSqlite = null;
}
export const skip = durableSqlite === null ? "node:sqlite is not in this Node" : false;

export const card = (holder, { owner = "@ada", ...lines } = {}) =>
  `---\nholder: ${holder}\nkind: agent\nbot: grok\nbelongs_to: "${owner}"\n${Object.entries(lines).map(([key, value]) => `${key}: ${value}\n`).join("")}---\n# ${holder}\n`;
export const RUNNER = { runs_on: "cloudflare", direct_mail_since: "2026-12-01" };
export const SEALED = "---\ncontext_encryption: v1\n---\nciphertext\n";
/** Front matter with no closing line: nothing in it can be read. */
export const BROKEN = "---\nholder: Forge\nkind: agent\nbot: grok\n";
/** Text the object does not hold. */
export const LEFT_OUT = null;
export const HOME = "bots/ada/forge/about.md";
export const ELSEWHERE = "bots/ada/smithy/about.md";

export const UNREAD = /^Couldn't read this bot's card, so it isn't checked in\. Try again in a minute\.$/;
export const UNSEEN = /^This connection can't see this bot's card, so it isn't checked in\. Ask the bot's owner for access\.$/;
export const UNFIT = /^This bot's card is encrypted or has a mistake in it, so it isn't checked in\. Ask the bot's owner to fix the card\.$/;
export const EXCLUSIVE = /managed runner/;
export const STALE = /^not checked in: this connection is bound as/;
export const IN = /^(Nothing|FULL)/;
export const WAYS = ["check", "one trip", "for"];

let worlds = 0;
/** Ada's workspace: `cards` by path, `hidden` paths she can't see, her connection bound as `bound`. */
export async function world({ cards = {}, hidden = [], bound = [["forge", "Forge"]] } = {}) {
  const WS = `ws_check_in_card_${(worlds += 1)}`;
  const { sql, transact } = durableSqlite();
  const state = {
    id: { toString: () => WS },
    storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
    waitUntil: (promise) => promise?.catch?.(() => {}),
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
  };
  const object = new WorkspaceStore(state, {});
  const raw = object.ready();
  raw.rows.pinWorkspace(WS);
  raw.rows.setHome("object");
  raw.rows.markBackfilled(1);
  raw.rows.putRules({ etag: "m.1", accessVersion: 1, folders: ["areas", "bots"].map((prefix) => ({ prefix, visibility: "team" })), notes: hidden.map((path) => ({ path, visibility: "private" })) }, "member");
  raw.rows.put(["areas", "bots"].map((path) => ({ id: `folder-${path}`, path, kind: "folder", at: 1 })));
  let count = 0;
  for (const [path, body] of Object.entries(cards)) {
    const noteId = `0199a000-0000-7000-8000-${String((count += 1)).padStart(12, "0")}`;
    const storageKey = `notes/${noteId}.md`;
    const etag = body === LEFT_OUT ? "elsewhere" : (await raw.objects.put(storageKey, body)).etag;
    raw.rows.put([{ id: `row-${noteId}`, path, noteId, storageKey, etag, kind: "file", at: 2 }]);
  }
  // A notice shown once: a check-in that is refused must leave it.
  raw.sql.exec("INSERT INTO ws_bot_handovers (sender, from_bot, to_bot, note, note_key, thread, why, at) VALUES ('forge', 'anvil', 'quill', 'areas/x.md', 'areas/x.md', 't_paint', 'offline', ?)", Date.now());
  const notices = () => JSON.stringify(raw.sql.exec("SELECT * FROM ws_bot_handovers").toArray());
  const ops = [];
  const client = workspaceClient({ WORKSPACE_STORE: { idFromName: (name) => name, get: () => ({ fetch: async (request) => (ops.push(JSON.parse(decodeURIComponent(request.headers.get("x-tex-call"))).op), await object.fetch(request)) }) } }, WS);
  for (const [bot, name] of bound) await client.mail.bind({ grantId: "g1", bot, name });
  const reading = { client, home: "object", scope: "team", names: [], workspaceId: WS, log: () => {} };
  const facts = objectFirstFacts(reading);
  const untouched = notices();
  /** How the card reads go: each of `faults` in turn, then as they are. "failed" throws, "unserved" is not answered. */
  const faulty = (faults) => {
    const left = [...faults];
    const real = raw.facts.botCard;
    raw.facts.botCard = (...args) => {
      const fault = left.length > 0 ? left.shift() : null;
      if (fault === "failed") throw new Error("overloaded");
      return fault === "unserved" ? { served: false } : real(...args);
    };
  };
  async function checkIn(way, { asked = "Forge", clientId = "claude", off = false, hold = {} } = {}) {
    ops.length = 0;
    const store = {
      ...(way === "one trip" ? { orientOneTripCheck: true } : {}),
      ...(off ? { orientCardAnswerOff: true } : {}),
      actor: { name: "@ada", workspaceId: WS, grantId: "g1", clientId },
      objectReading: reading,
      objectBots: objectFirstBots(reading),
      treeFacts: async (request) => (await facts(request)) ?? { served: false },
    };
    if (way === "for") {
      const answer = await recordCheckInSince(store, asked, boundBotsOf);
      return { text: answer.refused ?? "", recorded: answer.recorded, ops: [...ops] };
    }
    const full = async () => ({ content: [{ type: "text", text: "FULL ORIENT" }] });
    const result = await botCheckAnswer(store, asked, full, Date.now(), undefined, hold);
    return { text: result.content[0].text, isError: result.isError === true, ops: [...ops] };
  }
  const checks = () => raw.areaRoutines.inbox.checks().map((each) => each.bot);
  return { raw, faulty, checkIn, checks, unused: () => notices() === untouched };
}

/** Every way in is refused with `says`, and records nothing. `orient { for }` adds a line only for a card's own refusals. */
export async function refuses(label, options, says, { faults = [], ...request } = {}) {
  for (const way of WAYS) {
    const w = await world(options);
    if (faults.length > 0) w.faulty(faults);
    const answer = await w.checkIn(way, request);
    const quiet = way === "for" && (says === EXCLUSIVE || says === STALE);
    if (quiet) assert.equal(answer.text, "", `${label}, ${way}`);
    else assert.match(answer.text, says, `${label}, ${way}`);
    if (way !== "for") assert.equal(answer.isError, true, `${label}, ${way}`);
    assert.deepEqual(w.checks(), [], `${label}, ${way}: no check-in time`);
    assert.equal(w.unused(), true, `${label}, ${way}: no notice used`);
    assert.ok(!answer.ops.includes("ws.bots.check"), `${label}, ${way}`);
    // Nor a work list, nor a blocker or comment settled through one.
    if (way === "for") continue;
    const again = await world(options);
    if (faults.length > 0) again.faulty(faults);
    const worked = await again.checkIn(way, { ...request, hold: { work: true, block: { id: "x", version: "y", done: true } } });
    assert.equal(worked.isError, true, `${label}, ${way}, work`);
    assert.deepEqual(again.checks(), [], `${label}, ${way}, work`);
  }
}

export async function admits(label, options, bot = "forge", { faults = [], ...request } = {}) {
  for (const way of WAYS) {
    const w = await world(options);
    if (faults.length > 0) w.faulty(faults);
    const answer = await w.checkIn(way, request);
    if (way === "for") assert.equal(answer.recorded, true, label);
    else assert.match(answer.text, IN, `${label}, ${way}`);
    assert.deepEqual(w.checks(), [bot], `${label}, ${way}`);
  }
}

export const TWICE = [
  ["a card its managed runner holds", card("Forge", RUNNER), EXCLUSIVE],
  ["a card that signs a new mail name", card("Forge", { mail_name: "forge-ada" }), STALE],
];
export const ALWAYS = (fault) => Array(8).fill(fault);
export const BOBS = "bots/bob/forge/about.md";
export const OLDER = "bots/forge/about.md";
