/**
 * What was handed to Tex for a bot, and on which run's grant (SUPA-367, `docs/decisions/app-and-console/one-kind-of-bot.md`).
 * Tex keeps no grant, so a restart of its object ends the turns it had going. It says so by each grant's hash, and this
 * is where that hash is found again, in the workspace's own object: one it does not hold does nothing.
 *
 * **Once more, never twice.** A turn that had asked nothing that changes anything is delivered again, on a fresh grant.
 * One that had, or one already delivered again, is not: nobody can say what it did, so its bot reads "stopped" to
 * whoever sees it (`botStates.js` `signOf`) until a day has passed. A report may come twice, so each is keyed on the hash.
 *
 * **Until it is taken, when its computer had no place.** A bot held to its person's computers has no other place to
 * think. When this object itself refused to start its turn there (`turnStart`: full, or out of touch), nothing began, so
 * its messages wait and are offered again (`texBatch.js`), however often that happens.
 *
 * A row holds ids, a hash and where the message is: never a token, and never its words. It goes after a day, long past
 * the hour a grant can live.
 */

import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import { cardOnTex, onlyComputerOf } from "../botRunner/onTex.js";
import { HOMES } from "./api.js";
import { TEX_HELPER_OP, serveTexHelper } from "./texHelpers.js";
import { privateOwnerMail } from "./privateOwnerMail.js";
import { signsOf } from "./texSigns.js";
import { TEX_LIMIT_OP, serveTexLimit } from "./texLimits.js";

const { cardMailName } = botFolders;

export const TEX_GIVEN_OP = "ws.bots.texgiven";
const KEEP_MS = 24 * 60 * 60 * 1000;
/** The most kept for one bot; the oldest goes first. */
export const MAX_GIVEN = 200;
const MAX_MESSAGE = 32 * 1024;
/** Refusals of a start that only wait for the computer: nothing ran. */
const NO_PLACE = new Set(["busy", "offline"]);
/** Offered again after this; from then on the wait ends when the computer has a place (`texBots.js`, "computer_away"). */
const NEXT_OFFER_MS = 60 * 1000;

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_tex_given (run TEXT PRIMARY KEY, bot_id TEXT NOT NULL, bot TEXT NOT NULL, owner TEXT NOT NULL, again TEXT, message TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'given', at INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS ws_tex_given_bot ON ws_tex_given (bot_id, state, at)",
  "CREATE INDEX IF NOT EXISTS ws_tex_given_again ON ws_tex_given (again)",
  "CREATE INDEX IF NOT EXISTS ws_tex_given_at ON ws_tex_given (at)",
  // Each bot's last start of a turn on a computer, when it was refused for want of a place there.
  "CREATE TABLE IF NOT EXISTS ws_tex_no_place (bot TEXT PRIMARY KEY, at INTEGER NOT NULL)",
];
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const word = (value) => (typeof value === "string" && value !== "" ? value : null);

/** @param {{sql: any, rows: any, areaRoutines?: any, botStates?: any, tellTexAgain?: (message: object) => any}} store the workspace object's store */
export function texGiven(store, { now = Date.now } = {}) {
  const { sql, rows } = store;
  for (const statement of SCHEMA) sql.exec(statement);
  /** Runs being delivered again right now: a second report of one waits its turn. */
  const underway = new Set();
  const rowOf = (botId, run) => all(sql.exec("SELECT bot_id, bot, owner, again, message, state, at FROM ws_tex_given WHERE run = ? AND bot_id = ?", run, botId))[0] ?? null;
  const cardAt = (botId) => {
    const path = word(rows.byNoteId(botId)?.path);
    return path === null ? null : ((store.areaRoutines?.bots?.cards?.() ?? []).find((card) => card.path === path) ?? null);
  };
  const settle = (run, state) => sql.exec("UPDATE ws_tex_given SET state = ?, at = ? WHERE run = ?", state, now(), run);

  /** Whether this row's turn never began because its bot's computers, the only place it may think, had none for it. */
  const noPlace = (row, card) => card !== null && onlyComputerOf(card) !== null && all(sql.exec("SELECT at FROM ws_tex_no_place WHERE bot = ? AND at >= ?", row.bot, row.at)).length > 0;

  return {
    /** What a start of a bot's own turn on a computer was answered (`serveMachines.js`): the refusal's code, or null. */
    turnStart(bot, code) {
      if (NO_PLACE.has(code)) sql.exec("INSERT INTO ws_tex_no_place (bot, at) VALUES (?, ?) ON CONFLICT (bot) DO UPDATE SET at = excluded.at", bot, now());
      else sql.exec("DELETE FROM ws_tex_no_place WHERE bot = ?", bot);
    },

    /** About to be handed over. `again` is the lost run this one makes up for. */
    given({ run, bot, owner, again = null, message }) {
      const card = store.areaRoutines?.bots?.cardOfMail?.(bot) ?? null;
      const botId = card === null || !cardOnTex(card) ? null : word(rows.byPath(card.path)?.noteId);
      const kept = JSON.stringify(message ?? null);
      if (botId === null || word(run) === null || word(owner) === null || kept.length > MAX_MESSAGE) return { ok: false };
      const at = now();
      sql.exec("DELETE FROM ws_tex_given WHERE at <= ?", at - KEEP_MS);
      sql.exec("INSERT INTO ws_tex_given (run, bot_id, bot, owner, again, message, at) VALUES (?, ?, ?, ?, ?, ?, ?)", run, botId, bot, owner, word(again), kept, at);
      sql.exec("DELETE FROM ws_tex_given WHERE bot_id = ? AND run NOT IN (SELECT run FROM ws_tex_given WHERE bot_id = ? ORDER BY at DESC, rowid DESC LIMIT ?)", botId, botId, MAX_GIVEN);
      return { ok: true, ...(privateOwnerMail(store, card, message) ? { privateOwnerMail: true } : {}) };
    },

    /** Tex did not take it, so the message goes on the way any untaken one does. */
    dropped({ run }) {
      sql.exec("DELETE FROM ws_tex_given WHERE run = ?", run);
      return { ok: true };
    },

    /** Tex took it, as a turn of its own (`keeps`) or into the one going: what Agent Mail shows of the bot (`texSigns.js`). */
    taken({ run, keeps }) {
      const row = all(sql.exec("SELECT bot_id, bot, again, message, state, at FROM ws_tex_given WHERE run = ?", word(run)))[0] ?? null;
      if (row === null || row.state !== "given") return { ok: false };
      signsOf(store).taken(run, row, keeps === true);
      return { ok: true };
    },

    /** Tex ended these runs of `bot`'s itself: each turn is over. A run this object never handed over is nobody's here. */
    over({ bot, runs }) {
      for (const run of Array.isArray(runs) ? runs : []) {
        const row = all(sql.exec("SELECT bot_id, bot, state FROM ws_tex_given WHERE run = ? AND bot = ?", word(run), word(bot)))[0] ?? null;
        if (row !== null) signsOf(store).over(run, row);
      }
      return { ok: true };
    },

    whose({ botId, run }) {
      const row = rowOf(botId, run);
      return row === null ? { ok: false, known: false } : { ok: true, owner: row.owner, bot: row.bot };
    },

    /** `{ok: true, did: "again" | "held" | "marked" | "before"}`, or `{ok: false}` for a report to be sent again. */
    async lost({ botId, run, acted, limit, until }) {
      const row = rowOf(botId, run);
      if (row === null || row.state !== "given") return { ok: true, did: "before" };
      const card = cardAt(botId);
      const waits = acted === false && store.texBatch && noPlace(row, card);
      if (acted !== false || (row.again !== null && !waits)) {
        settle(run, "lost");
        signsOf(store).lost(run, row, true);
        if (card !== null) store.botStates?.changed?.(card.path);
        return { ok: true, did: "marked" };
      }
      // Handed over again already, whether or not anybody heard the answer.
      if (all(sql.exec("SELECT run FROM ws_tex_given WHERE again = ? LIMIT 1", run)).length > 0) return { ok: true, did: "before" };
      if (underway.has(run)) return { ok: false };
      const { type, others = [], ...message } = JSON.parse(row.message);
      // Nobody is left to deliver it to.
      if (card === null) return { ok: true, did: "before" };
      // Stopped by a day's limit: a fresh grant would meet it too, so its messages wait for the day to end. No place on its
      // computer is waited for too.
      if ((word(limit) !== null || waits) && store.texBatch) {
        const bot = cardMailName(card);
        const waiting = [{ ...message, type, bot }, ...others.map((each) => ({ ...each, bot }))];
        if (!store.texBatch.heldUntil(card, waiting, null, word(limit) !== null ? until : now() + NEXT_OFFER_MS)) return { ok: false };
        settle(run, "again");
        signsOf(store).lost(run, row, false);
        return { ok: true, did: "held" };
      }
      underway.add(run);
      try {
        const told = await store.tellTexAgain?.({ ...message, ...(others.length > 0 ? { others } : {}), ...(type === "mail" ? {} : { type }), bot: cardMailName(card), again: run });
        if (told?.ok !== true) return { ok: false };
        settle(run, "again");
        return { ok: true, did: "again" };
      } finally {
        underway.delete(run);
      }
    },

    /** The last run of this bot that was lost part way, as `{since, until}`, or null. */
    lostOn(card, at) {
      const botId = word(rows.byPath(card.path)?.noteId);
      const row = botId === null ? undefined : all(sql.exec("SELECT at FROM ws_tex_given WHERE bot_id = ? AND state = 'lost' AND at > ? ORDER BY at DESC LIMIT 1", botId, at - KEEP_MS))[0];
      return row === undefined ? null : { since: row.at, until: row.at + KEEP_MS };
    },
  };
}

const of = (store) => (store.texGiven ??= texGiven(store));
const ACTS = new Set(["given", "taken", "over", "dropped", "whose", "lost"]);

/**
 * `ws.bots.texgiven`, `ws.bots.texhelper` (`texHelpers.js`) and `ws.bots.texlimit` (`texLimits.js`), asked by the
 * gateway alone (`botRunner/texBots.js`) and no reader's call. Only a workspace whose home is its object keeps any.
 */
export async function serveTexBots(store, op, fields) {
  if (!store.sql || store.rows.home() !== HOMES.OBJECT) return { ok: false, found: false };
  if (op === TEX_HELPER_OP) return serveTexHelper(store, fields);
  if (op === TEX_LIMIT_OP) return serveTexLimit(store, fields);
  return op === TEX_GIVEN_OP && ACTS.has(fields.act) ? await of(store)[fields.act](fields) : { ok: false };
}

/** `turnStart` for a start of a bot's own turn on a computer here. */
export const turnStart = (store, bot, code) => (store.sql && store.rows?.home?.() === HOMES.OBJECT ? of(store).turnStart(bot, code) : null);

/** `lostOn` for a bot's sign (`botStates.js`): only a bot on Tex's system has one. */
export const lostOn = (store, card, at) => (store.sql && cardOnTex(card) ? of(store).lostOn(card, at) : null);
