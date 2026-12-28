/**
 * The day's limit of a bot on Tex's system (SUPA-367, `docs/decisions/app-and-console/one-kind-of-bot.md`), by the box's
 * rules (`botRunner/gate.js`, `infra/bot-runner/src/ledger.js`): no run starts once the day's spend (`botSpend.js`) reaches
 * the card's `daily_limit` plus what its person raised today, a person's urgent line still starts a bounded number of
 * runs past it, and its person hears of it once.
 *
 * A row is one bot's day, by the note id of its card, so a rename keeps it and midnight Eastern ends it. A run let past
 * the limit is kept by its grant's hash, so every model call of that run, and of no other, is let past too
 * (`botDayLimit`). A person's own cap (`daily_cap`) is told once a day to that person, whichever of their bots here met it.
 *
 * What was spent can't be read: that is said (`ok: false`), and no run starts on it.
 */

import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import { cardOnOurModels, cardOnTex } from "../botRunner/onTex.js";
import { botSpentToday, dayEnds } from "./botSpend.js";
import { totalToday } from "./botsTotal.js";

const { runSettings, spendDay } = botRunner;

export const TEX_LIMIT_OP = "ws.bots.texlimit";
/** Runs a day past the limit for a person's urgent line (SUPA-267 decision 1), as the box allows (`gate.js`). */
export const MAX_EXTRA_RUNS = 30;
/** The most one press raises by; the app's button is `RAISE_STEP`. */
const MAX_RAISE_USD = 100;
const RUN = /^[0-9a-f]{64}$/;

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_tex_limits (bot_id TEXT PRIMARY KEY, day TEXT NOT NULL, raised_usd REAL NOT NULL DEFAULT 0, extra INTEGER NOT NULL DEFAULT 0)",
  "CREATE TABLE IF NOT EXISTS ws_tex_exempt (run TEXT PRIMARY KEY, bot_id TEXT NOT NULL, day TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS ws_tex_exempt_day ON ws_tex_exempt (day)",
  // Who was told of which limit today: a bot's id, or a person's for their own cap.
  "CREATE TABLE IF NOT EXISTS ws_tex_limit_told (who TEXT PRIMARY KEY, day TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS ws_tex_limit_told_day ON ws_tex_limit_told (day)",
];
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const word = (value) => (typeof value === "string" && value !== "" ? value : null);
const setUp = (sql) => SCHEMA.forEach((statement) => sql.exec(statement));

function rowOf(sql, botId, day) {
  const row = all(sql.exec("SELECT raised_usd, extra FROM ws_tex_limits WHERE bot_id = ? AND day = ?", botId, day))[0];
  return { raisedUsd: Number(row?.raised_usd ?? 0), extra: Number(row?.extra ?? 0) };
}

function keepRow(sql, botId, day, { raisedUsd, extra }) {
  sql.exec("INSERT INTO ws_tex_limits (bot_id, day, raised_usd, extra) VALUES (?, ?, ?, ?) ON CONFLICT (bot_id) DO UPDATE SET day = excluded.day, raised_usd = excluded.raised_usd, extra = excluded.extra", botId, day, raisedUsd, extra);
}

/**
 * What the bot with card id `botId` may spend today: `usd`, its card's limit and today's raise; `until`, when the day
 * ends; and `exempt`, true only for a run a person's urgent line started past it, named by its grant's hash.
 */
export function botDayLimit(sql, botId, props, now = Date.now(), run = null) {
  setUp(sql);
  const day = spendDay(now);
  const exempt = typeof run === "string" && all(sql.exec("SELECT 1 AS let FROM ws_tex_exempt WHERE run = ? AND bot_id = ? AND day = ?", run, botId, day)).length === 1;
  return { usd: runSettings(props).dailyLimit + rowOf(sql, botId, day).raisedUsd, until: dayEnds(now), exempt };
}

/** @param {{sql: any, rows: any, areaRoutines?: any, texBatch?: any}} store the workspace object's store */
export function texLimits(store, { now = Date.now, spent = botSpentToday } = {}) {
  const { sql, rows } = store;
  setUp(sql);
  /** The bot `mail` signs for as `{botId, card}`, only while its card says it is on Tex's system. */
  function onTex(mail) {
    const card = store.areaRoutines?.bots?.cardOfMail?.(mail) ?? null;
    const botId = card === null || !cardOnTex(card) ? null : word(rows.byPath(card.path)?.noteId);
    return botId === null ? null : { botId, card };
  }
  const today = ({ botId, card }, run = null) => {
    const at = now();
    const { usd, until, exempt } = botDayLimit(sql, botId, card.props, at, run);
    const spentUsd = spent(sql, botId, at).usd;
    // One on a computer runs on a sign-in, so the bots' total never holds it.
    const total = cardOnOurModels(card) ? totalToday(store, at) : null;
    const spentOut = total !== null && total.leftUsd <= 0;
    return { spentUsd, limitUsd: usd, raisedUsd: rowOf(sql, botId, spendDay(at)).raisedUsd, until, over: (spentUsd >= usd || spentOut) && !exempt, ...(spentOut ? { totalUsd: total.totalUsd } : {}) };
  };

  return {
    /** The bot's day as it stands: what it spent, may spend and was raised by, and whether it is over. */
    today({ bot }) {
      const found = onTex(bot);
      return found === null ? { ok: false } : { ok: true, ...today(found) };
    },

    /** Before a run starts: as `today`, and a person's urgent line (`human`) past the limit lets this one run by. */
    check({ bot, run, human }) {
      const found = onTex(bot);
      if (found === null || typeof run !== "string" || !RUN.test(run)) return { ok: false };
      const facts = today(found, run);
      const day = spendDay(now());
      const kept = rowOf(sql, found.botId, day);
      if (!facts.over || human !== true || kept.extra >= MAX_EXTRA_RUNS) return { ok: true, ...facts };
      sql.exec("DELETE FROM ws_tex_exempt WHERE day < ?", day);
      sql.exec("INSERT INTO ws_tex_exempt (run, bot_id, day) VALUES (?, ?, ?)", run, found.botId, day);
      keepRow(sql, found.botId, day, { ...kept, extra: kept.extra + 1 });
      return { ok: true, ...facts, over: false, extra: kept.extra + 1 };
    },

    /** A run let past the limit that never started does not use one up. */
    unused({ run }) {
      const held = all(sql.exec("SELECT bot_id, day FROM ws_tex_exempt WHERE run = ?", String(run)))[0];
      if (held === undefined) return { ok: true };
      sql.exec("DELETE FROM ws_tex_exempt WHERE run = ?", String(run));
      const kept = rowOf(sql, held.bot_id, held.day);
      if (kept.extra > 0) keepRow(sql, held.bot_id, held.day, { ...kept, extra: kept.extra - 1 });
      return { ok: true };
    },

    /** Today's limit goes up by `usd`, and what was held for tomorrow goes now. */
    raise({ bot, usd }) {
      const found = onTex(bot);
      if (found === null || !(Number.isFinite(usd) && usd > 0 && usd <= MAX_RAISE_USD)) return { ok: false };
      const day = spendDay(now());
      const kept = rowOf(sql, found.botId, day);
      const raisedUsd = kept.raisedUsd + usd;
      keepRow(sql, found.botId, day, { ...kept, raisedUsd });
      // Over again is told again: it is another limit.
      sql.exec("DELETE FROM ws_tex_limit_told WHERE who = ?", `bot:${found.botId}`);
      store.texBatch?.release(found.card);
      return { ok: true, raisedUsd };
    },

    /** True for the first to say it: the bot's limit once a day for each bot, a person's cap once a day for the person. */
    tell({ bot, limit, userId }) {
      const found = onTex(bot);
      const who = found === null ? null : limit === "bot_limit" ? `bot:${found.botId}` : limit === "daily_cap" && word(userId) !== null ? `person:${userId}` : null;
      if (who === null) return { ok: false };
      const day = spendDay(now());
      if (all(sql.exec("SELECT 1 AS told FROM ws_tex_limit_told WHERE who = ? AND day = ?", who, day)).length === 1) return { ok: true, first: false };
      sql.exec("DELETE FROM ws_tex_limit_told WHERE day < ?", day);
      sql.exec("INSERT INTO ws_tex_limit_told (who, day) VALUES (?, ?)", who, day);
      return { ok: true, first: true, who };
    },

    /** Its mail could not be written, so the next one to meet the limit says it. */
    untold({ who }) {
      sql.exec("DELETE FROM ws_tex_limit_told WHERE who = ?", String(who));
      return { ok: true };
    },
  };
}

const ACTS = new Set(["today", "check", "unused", "raise", "tell", "untold"]);

/** `ws.bots.texlimit`, asked by the gateway alone (`botRunner/texBots.js`, `appRoute.js`). */
export function serveTexLimit(store, fields) {
  if (!ACTS.has(fields.act) || !store.sql) return { ok: false };
  try {
    return (store.texLimits ??= texLimits(store))[fields.act](fields);
  } catch (error) {
    console.log(JSON.stringify({ event: "tex_limit_unread", act: fields.act, reason: String(error?.name ?? "Error") }));
    return { ok: false };
  }
}
