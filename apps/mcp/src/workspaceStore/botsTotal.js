/**
 * What all of a workspace's bots together may spend on AI in one Eastern day (Seyi, 2026-12-28;
 * docs/decisions/observability/bots-daily-total.md): the `daily_total:` dollars in the front matter of the bots
 * folder's own `about.md`. A workspace with no such line has no total, and each bot has its own `daily_limit` alone.
 *
 * Only money that is really paid counts: a bot whose card bills to a key (`paidByKey`), and one that runs on Tex. A bot
 * on a sign-in has dollars at list price that nobody is charged, so it is neither counted nor held.
 */

import botRunner from "../../../../packages/shared/src/botRunner.cjs";

const { spendDay } = botRunner;
const SCHEMA = "CREATE TABLE IF NOT EXISTS ws_bots_total (day TEXT PRIMARY KEY, micro_usd INTEGER NOT NULL) WITHOUT ROWID";

/** The dollars a `daily_total:` line says, or null for no line. One that is no amount is 0: a typo never lifts the total. */
export function totalOf(value) {
  if (value === undefined || value === null || String(value).trim() === "") return null;
  const usd = Number(String(value).trim().replace(/^\$/, ""));
  return Number.isFinite(usd) && usd > 0 ? usd : 0;
}

/** Counts `microUsd` on all the bots' day. */
export function addToTotal(sql, microUsd, now) {
  if (!(microUsd > 0)) return;
  sql.exec(SCHEMA);
  const day = spendDay(now);
  // full-scan-ok: one row, today's; the day before goes as the next one starts
  sql.exec("DELETE FROM ws_bots_total WHERE day <> ?", day);
  sql.exec("INSERT INTO ws_bots_total (day, micro_usd) VALUES (?, ?) ON CONFLICT (day) DO UPDATE SET micro_usd = micro_usd + excluded.micro_usd", day, Math.ceil(microUsd));
}

/** `{totalUsd, paidUsd}` for today: `totalUsd` is null when the workspace sets no total. */
export function spendingToday(store, now) {
  const totalUsd = totalOf(store.areaRoutines?.bots?.dailyTotal?.());
  store.sql.exec(SCHEMA);
  const [row] = store.sql.exec("SELECT micro_usd FROM ws_bots_total WHERE day = ?", spendDay(now)).toArray();
  const paidUsd = (row?.micro_usd ?? 0) / 1e6;
  return { totalUsd, paidUsd };
}

/** `{totalUsd, paidUsd, leftUsd}` for today, or null when the workspace sets no total. */
export function totalToday(store, now) {
  const { totalUsd, paidUsd } = spendingToday(store, now);
  if (totalUsd === null) return null;
  return { totalUsd, paidUsd, leftUsd: Math.max(0, totalUsd - paidUsd) };
}
