/**
 * What all of a workspace's bots together may spend on AI in one Eastern day (Seyi, 2026-12-28;
 * docs/decisions/observability/bots-daily-total.md): the `daily_total:` dollars in the front matter of the bots
 * folder's own `about.md`. A workspace with no such line has no total, and each bot has its own `daily_limit` alone.
 *
 * Only money that is really paid counts: a bot whose card bills to a key (`paidByKey`), and one that runs on Tex. A bot
 * on a sign-in has dollars at list price that nobody is charged, so it is neither counted nor held.
 */

import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import { cardOnOurModels } from "../botRunner/onTex.js";
import { hasTable } from "./hasTable.js";

const { paidByKey, spendDay } = botRunner;
const SCHEMA = "CREATE TABLE IF NOT EXISTS ws_bots_total (day TEXT PRIMARY KEY, micro_usd INTEGER NOT NULL) WITHOUT ROWID";

/** The dollars a `daily_total:` line says, or null for no line. A line with no amount (an empty value, or a bare
 *  `daily_total:` that parses as `[]`) is 0: a typo or a cleared value never lifts the total. */
export function totalOf(value) {
  if (value === undefined || value === null) return null;
  const said = (Array.isArray(value) ? value.join("") : String(value)).trim();
  const usd = Number(said.replace(/^\$/, ""));
  return Number.isFinite(usd) && usd > 0 ? usd : 0;
}

const isPaidCard = (props) => paidByKey(props) || cardOnOurModels({ props });

/** Note ids of the bots whose spend is paid money: a card billed to a key, or one on our own models. */
export function paidBotIds(store) {
  const ids = new Set();
  for (const card of store.areaRoutines?.bots?.cards?.() ?? []) {
    if (!isPaidCard(card.props)) continue;
    const row = store.rows?.byPath?.(card.path);
    if (typeof row?.noteId === "string") ids.add(row.noteId);
  }
  return ids;
}

/** Whether every bot in the workspace is a paid card (so project-day rows, which hold no bot id, are all paid). */
export function allBotsPaid(store) {
  let all = true;
  for (const card of store.areaRoutines?.bots?.cards?.() ?? []) {
    const row = store.rows?.byPath?.(card.path);
    if (typeof row?.noteId !== "string") continue;
    if (!isPaidCard(card.props)) all = false;
  }
  return all;
}

/** Today's already-counted spend from the rows that predate `ws_bots_total` (first look on deploy day). Box reports
 *  put their paid dollars in the project day rows, not in `ws_bot_spend`, so take the larger of the bot rows' paid
 *  sum and the day's recorded project spend; this can only count more, never reset the cap mid-day. */
function seedFrom(sql, day, ids, everyPaid = false) {
  let bots = 0;
  if (ids instanceof Set && ids.size > 0 && hasTable(sql, "ws_bot_spend")) {
    // full-scan-ok: one row per bot for one day; a workspace has few bots, and this runs only once on deploy day
    for (const row of sql.exec("SELECT bot, micro_usd FROM ws_bot_spend WHERE day = ?", day).toArray()) {
      if (ids.has(row.bot)) bots += row.micro_usd;
    }
  }
  // Project-day rows have no bot id, so they are used only when every bot is a paid card; otherwise they could count
  // a sign-in bot's dollars, which nobody is charged.
  let projects = 0;
  if (everyPaid && hasTable(sql, "ws_project_use")) {
    for (const row of sql.exec("SELECT micro_usd FROM ws_project_use WHERE day = ?", day).toArray()) projects += row.micro_usd ?? 0;
  }
  return Math.max(bots, projects);
}

/** Counts `microUsd` on all the bots' day. On the first count of a day without a row, seeds from today's paid spend already in `ws_bot_spend`. */
export function addToTotal(sql, microUsd, now, paidIds = () => null, everyPaid = () => false) {
  if (!(microUsd > 0)) return;
  sql.exec(SCHEMA);
  const day = spendDay(now);
  // A brand-new table on deploy day starts from what paid bots spent today before it existed. (Called before this
  // answer's own spend is added to ws_bot_spend, so that spend is not counted twice.)
  // full-scan-ok: the table holds today's single row; LIMIT 1
  const fresh = sql.exec("SELECT 1 AS hit FROM ws_bots_total LIMIT 1").toArray().length === 0;
  // full-scan-ok: one row, today's; the day before goes as the next one starts
  sql.exec("DELETE FROM ws_bots_total WHERE day <> ?", day);
  const seed = fresh ? seedFrom(sql, day, paidIds(), everyPaid()) : 0;
  sql.exec("INSERT INTO ws_bots_total (day, micro_usd) VALUES (?, ?) ON CONFLICT (day) DO UPDATE SET micro_usd = micro_usd + excluded.micro_usd", day, seed + Math.ceil(microUsd));
}

/** `{totalUsd, paidUsd}` for today: `totalUsd` is null when the workspace sets no total. */
export function spendingToday(store, now) {
  const totalUsd = totalOf(store.areaRoutines?.bots?.dailyTotal?.());
  store.sql.exec(SCHEMA);
  const day = spendDay(now);
  // Only a brand-new table (first deploy mid-day) seeds today's already-counted paid spend; a later day starts at zero.
  // full-scan-ok: the table holds today's single row; LIMIT 1
  if (store.sql.exec("SELECT 1 AS hit FROM ws_bots_total LIMIT 1").toArray().length === 0) {
    store.sql.exec("INSERT INTO ws_bots_total (day, micro_usd) VALUES (?, ?)", day, seedFrom(store.sql, day, paidBotIds(store), allBotsPaid(store)));
  }
  const [row] = store.sql.exec("SELECT micro_usd FROM ws_bots_total WHERE day = ?", day).toArray();
  const paidUsd = (row?.micro_usd ?? 0) / 1e6;
  return { totalUsd, paidUsd };
}

/** `{totalUsd, paidUsd, leftUsd}` for today, or null when the workspace sets no total. */
export function totalToday(store, now) {
  const { totalUsd, paidUsd } = spendingToday(store, now);
  if (totalUsd === null) return null;
  return { totalUsd, paidUsd, leftUsd: Math.max(0, totalUsd - paidUsd) };
}
