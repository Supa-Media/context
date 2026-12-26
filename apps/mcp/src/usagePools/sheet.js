/**
 * The one Finance-owned sheet behind usage pools (SUPA-240, brief requirement 8): every pool, percentage window, bot
 * rating, applied assignment and the kill switch, one row each. Pure: text in, state out, and back. The gateway's
 * `usage_pools` tool is its only writer (`tools/usagePools.js`); the bot runner's gate only reads it.
 *
 * A sheet that does not read back whole is no sheet at all, so a broken hand edit leaves every bot on its card.
 * It never holds a login, a token or a provider's account id: `account` is the environment's slot name, or `own`.
 */
import { parseSheet, serializeSheet } from "../sheets/csv.js";

export const USAGE_SHEET_PATH = "organization/areas/finance/usage-pools.csv";
export const USAGE_HARNESSES = Object.freeze(["claude-code", "codex", "antigravity"]);

const COLUMNS = Object.freeze([
  "type", "id", "bot", "pool", "harness", "account", "model", "rank", "unsure", "not_allowed", "price_usd", "free",
  "personal", "enabled", "ended_early", "models", "allowed_bots", "window", "left_percent", "read_at", "reset_at",
  "read_source", "points_per_hour", "rate_source", "rate_at", "dollars_per_point", "value", "by", "at",
]);

const words = (value) => String(value ?? "").split(/\s+/).filter(Boolean);
const bool = (value) => value === "true";
const number = (value) => {
  if (value === "" || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};
const text = (value) => (value === null || value === undefined ? "" : String(value));

export function emptyUsage() {
  return { kill: false, pools: [], ratings: [], assignments: [] };
}

/** `{state}`, or `{error}` for a sheet that does not read back whole. No sheet yet (`null` or blank) is empty state. */
export function readUsageSheet(source) {
  if (source === null || source === undefined || String(source).trim() === "") return { state: emptyUsage() };
  const sheet = parseSheet(String(source));
  if (sheet.errors.length) return { error: "the sheet does not read back whole" };
  const names = new Set(sheet.columns.map((column) => column.name));
  if (!names.has("type")) return { error: "the sheet has no type column" };
  const state = emptyUsage();
  const windows = [];
  for (const row of sheet.rows) {
    if (row.type === "kill") {
      // Anything but a plain "off" kills: a mistyped switch fails safe.
      state.kill = row.value !== "off";
    } else if (row.type === "pool") {
      if (!row.id || state.pools.some((pool) => pool.id === row.id)) return { error: `pool ids must be present and unique (${row.id || "blank"})` };
      state.pools.push({
        id: row.id, harness: row.harness, account: row.account || "own", priceUsd: number(row.price_usd), free: bool(row.free),
        // Company ownership is the default only for a row that does not say personal.
        companyOwned: row.personal !== "true", personal: row.personal === "true", enabled: row.enabled === "true",
        endedEarly: row.ended_early ?? "", models: words(row.models), allowedBots: words(row.allowed_bots), windows: [],
      });
    } else if (row.type === "window") {
      windows.push(row);
    } else if (row.type === "rating") {
      state.ratings.push({ bot: row.bot, model: row.model, rank: number(row.rank) ?? 1, unsure: bool(row.unsure), notAllowed: bool(row.not_allowed) });
    } else if (row.type === "assignment") {
      state.assignments.push({ bot: row.bot, pool: row.pool, harness: row.harness, account: row.account || "own", model: row.model, by: row.by ?? "", at: row.at ?? "" });
    } else if (row.type !== "") {
      return { error: `unknown row type ${row.type}` };
    }
  }
  for (const row of windows) {
    const pool = state.pools.find((each) => each.id === row.pool);
    if (!pool) return { error: `a window names no pool (${row.pool})` };
    pool.windows.push({
      name: row.window,
      reading: { leftPercent: number(row.left_percent), at: row.read_at, source: row.read_source, resetAt: row.reset_at },
      resetAt: row.reset_at,
      pointsPerHour: number(row.points_per_hour),
      rateSource: row.rate_source,
      rateAt: row.rate_at,
      dollarsPerPoint: number(row.dollars_per_point),
    });
  }
  return { state };
}

export function writeUsageSheet(state) {
  const rows = [
    { type: "kill", value: state.kill ? "on" : "off" },
    ...state.pools.map((pool) => ({
      type: "pool", id: pool.id, harness: pool.harness, account: pool.account, price_usd: text(pool.priceUsd), free: String(pool.free === true),
      personal: String(pool.personal === true), enabled: String(pool.enabled === true), ended_early: pool.endedEarly ?? "",
      models: pool.models.join(" "), allowed_bots: pool.allowedBots.join(" "),
    })),
    ...state.pools.flatMap((pool) => pool.windows.map((window) => ({
      type: "window", pool: pool.id, window: window.name, left_percent: text(window.reading.leftPercent), read_at: text(window.reading.at),
      reset_at: text(window.resetAt), read_source: text(window.reading.source), points_per_hour: text(window.pointsPerHour),
      rate_source: text(window.rateSource), rate_at: text(window.rateAt), dollars_per_point: text(window.dollarsPerPoint),
    }))),
    ...state.ratings.map((rating) => ({ type: "rating", bot: rating.bot, model: rating.model, rank: text(rating.rank), unsure: String(rating.unsure === true), not_allowed: String(rating.notAllowed === true) })),
    ...state.assignments.map((each) => ({ type: "assignment", bot: each.bot, pool: each.pool, harness: each.harness, account: each.account, model: each.model, by: each.by, at: each.at })),
  ];
  return serializeSheet({ columns: COLUMNS.map((name) => ({ name, type: "text" })), rows });
}

/** The planner's bots: each bot's ratings spread over the pools that serve the rated model. */
export function plannerBots(state) {
  const bots = new Map();
  for (const rating of state.ratings) {
    const list = bots.get(rating.bot) ?? [];
    for (const pool of state.pools) {
      if (pool.models.includes(rating.model)) list.push({ poolId: pool.id, model: rating.model, rank: rating.rank, unsure: rating.unsure, allowed: rating.notAllowed !== true });
    }
    bots.set(rating.bot, list);
  }
  return [...bots].map(([id, ratings]) => ({ id, ratings }));
}
