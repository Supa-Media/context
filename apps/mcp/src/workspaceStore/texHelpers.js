/**
 * Which run of a bot started which helper (SUPA-367, `docs/decisions/app-and-console/one-kind-of-bot.md`): kept so a
 * bot on Tex's system can be given a fresh grant when a helper finishes long after the grant that started it ran out.
 *
 * Written only for a call on a live run grant of that bot (`botRunner/texBots.js` `helperAction`), which gives the grant's
 * hash and its person. A wake must name all three: the bot, the helper and that hash. It lives in the workspace's own
 * object, so no ask can name another workspace's bot: its object has no such row.
 *
 * A bot is its card's note id, which stays when the bot is renamed or moved, so the next bot to take a freed name
 * inherits nothing. Ids and a hash only: no token, no path, no word of anybody's.
 */

import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import botRun from "../../../../packages/shared/src/texContract/botRun.cjs";
import { cardOnTex } from "../botRunner/onTex.js";
import { signsOf } from "./texSigns.js";

const { cardMailName, cardName, cardOwner } = botFolders;
const { BOT_HELPER_TTL_MS } = botRun;

export const TEX_HELPER_OP = "ws.bots.texhelper";
/** The most helpers remembered for one bot; the oldest goes first. */
export const MAX_HELPERS = 200;

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_tex_helpers (bot_id TEXT NOT NULL, helper TEXT NOT NULL, run TEXT NOT NULL, user_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (bot_id, helper))",
  "CREATE INDEX IF NOT EXISTS ws_tex_helpers_at ON ws_tex_helpers (at)",
];
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const word = (value) => (typeof value === "string" && value !== "" ? value : null);

/** @param {{sql: any, rows: any, areaRoutines?: any}} store the workspace object's store */
export function texHelpers(store, { now = Date.now } = {}) {
  const { sql, rows } = store;
  for (const statement of SCHEMA) sql.exec(statement);
  const bots = () => store.areaRoutines?.bots ?? null;

  /** The bot `mail` signs for as `{id, card}`, only when its card says it is on Tex's system. */
  function onTex(card) {
    if (!card || !cardOnTex(card)) return null;
    const id = word(rows.byPath(card.path)?.noteId);
    return id === null ? null : { id, card };
  }

  return {
    started({ bot, helper, run, userId }) {
      const found = onTex(bots()?.cardOfMail?.(bot));
      if (found === null || [helper, run, userId].some((each) => word(each) === null)) return { ok: false };
      const at = now();
      sql.exec("DELETE FROM ws_tex_helpers WHERE at <= ?", at - BOT_HELPER_TTL_MS);
      sql.exec("INSERT INTO ws_tex_helpers (bot_id, helper, run, user_id, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (bot_id, helper) DO UPDATE SET run = excluded.run, user_id = excluded.user_id, at = excluded.at", found.id, helper, run, userId, at);
      sql.exec("DELETE FROM ws_tex_helpers WHERE bot_id = ? AND helper NOT IN (SELECT helper FROM ws_tex_helpers WHERE bot_id = ? ORDER BY at DESC, rowid DESC LIMIT ?)", found.id, found.id, MAX_HELPERS);
      signsOf(store).helpers(bot);
      return { ok: true };
    },

    /** The helper is over: nothing wakes its bot for it again. Safe to repeat. */
    settled({ bot, helper, userId }) {
      const found = onTex(bots()?.cardOfMail?.(bot));
      if (found === null) return { ok: false };
      sql.exec("DELETE FROM ws_tex_helpers WHERE bot_id = ? AND helper = ? AND user_id = ?", found.id, helper, userId);
      signsOf(store).helpers(bot);
      return { ok: true };
    },

    /** Whose bot a wake is for, as its card reads now: `{found: true, bot, name, owner, path, userId}`, or `{found: false}`. */
    find({ botId, helper, run }) {
      const row = all(sql.exec("SELECT user_id FROM ws_tex_helpers WHERE bot_id = ? AND helper = ? AND run = ? AND at > ?", botId, helper, run, now() - BOT_HELPER_TTL_MS))[0];
      const path = row === undefined ? null : word(rows.byNoteId(botId)?.path);
      const found = path === null ? null : onTex((bots()?.cards?.() ?? []).find((card) => card.path === path));
      const owner = found === null ? "" : cardOwner(found.card);
      const bot = found === null ? null : word(cardMailName(found.card));
      if (owner === "" || bot === null) return { found: false };
      return { found: true, bot, name: cardName(found.card) || bot, owner, path, userId: row.user_id };
    },

    /** Whether a helper this run started is still going, or its end has not brought the bot back yet. */
    goingOf: (botId, run) => all(sql.exec("SELECT 1 AS held FROM ws_tex_helpers WHERE bot_id = ? AND run = ? AND at > ? LIMIT 1", botId, run, now() - BOT_HELPER_TTL_MS)).length > 0,

    /**
     * The one wake this row is good for is about to be answered: true for the first ask alone, and the row is gone.
     * `next` is the grant the bot is woken on, for what Agent Mail shows of it (`texSigns.js`).
     */
    woken({ botId, helper, run, next }) {
      const held = all(sql.exec("SELECT 1 AS held FROM ws_tex_helpers WHERE bot_id = ? AND helper = ? AND run = ?", botId, helper, run)).length === 1;
      if (held) sql.exec("DELETE FROM ws_tex_helpers WHERE bot_id = ? AND helper = ?", botId, helper);
      const card = held && word(next) !== null ? onTex((bots()?.cards?.() ?? []).find((each) => each.path === rows.byNoteId(botId)?.path)) : null;
      if (card !== null) signsOf(store).woken(run, { bot_id: botId, bot: cardMailName(card.card) }, next);
      return { ok: held };
    },
  };
}

const ACTS = new Set(["started", "settled", "find", "woken"]);

/** The one of this object's store. */
export const helpersOf = (store) => (store.texHelpers ??= texHelpers(store));

/** `ws.bots.texhelper`, asked by the gateway alone (`botRunner/texBots.js`). */
export function serveTexHelper(store, fields) {
  if (!ACTS.has(fields.act) || !store.sql) return { ok: false, found: false };
  return helpersOf(store)[fields.act](fields);
}
