/**
 * What each bot that runs on Tex spent today (SUPA-367), in the workspace's own object beside the bots' other rows: one
 * row a bot a day, by the note id of its card, so a rename keeps the count, and by the Eastern day a card's
 * `daily_limit` counts in (`botRunner.cjs` `spendDay`). Whole millionths of a dollar, at list price.
 *
 * - `ws.botspend.check {bot, handles, run?, total?, ...reader}` → `{served, bot, usd, limitUsd, until, over, total}`; `total` is
 *   what all the bots together may still spend (`botsTotal.js`), or null
 * - `ws.botspend.add {bot, handles, microUsd, key?, use?, ...reader}` → `{served, bot, usd}`: the same `key` counts once;
 *   `use`, the gateway's own alone, is what one answer used and for which projects (`projectUse.js`)
 *
 * `bot` is the mail name of the bot whose run is asking, read from its grant by the gateway, and answered as its id, or
 * null when it is not that person's bot (`botStores.js` `openStore`). Asking also writes the bot down as one that has run
 * here, so its card's deletion reaches Tex even when it never kept a chat. Both are the gateway's alone (`door.js`).
 *
 * What can't be read throws, so it is never read as nothing spent.
 */

import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import { cardOnOurModels } from "../botRunner/onTex.js";
import { HOMES } from "./api.js";
import { addRun, addUse, isUse, projectsOf } from "./projectUse.js";
import { isBotStoreOp, openStore, serveBotStores } from "./botStores.js";
import { addToTotal, allBotsPaid, paidBotIds, totalToday } from "./botsTotal.js";
import { stopAgent } from "./helperCache.js";
import { flashCharge } from "./flashCharge.js";
import { botDayLimit } from "./texLimits.js";

const { paidByKey, spendDay } = botRunner;

export const BOT_SPEND_OPS = Object.freeze({ CHECK: "ws.botspend.check", ADD: "ws.botspend.add", FLASH: "ws.botspend.flash" });
export const isBotSpendOp = (op) => Object.values(BOT_SPEND_OPS).includes(op);
/**
 * The gateway's own count, for a helper's box: no person is asking, so there is no member to judge it by, and the
 * workspace's rules alone decide. Only the spend: opening or listing a bot's chats always names who asks.
 */
export const isOwnSpend = (op, fields) => isBotSpendOp(op) && fields.own === true;

const SCHEMA = "CREATE TABLE IF NOT EXISTS ws_bot_spend (bot TEXT NOT NULL, day TEXT NOT NULL, micro_usd INTEGER NOT NULL, PRIMARY KEY (bot, day)) WITHOUT ROWID";
const KEYS_SCHEMA = "CREATE TABLE IF NOT EXISTS ws_bot_spend_keys (bot TEXT NOT NULL, key TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (bot, key)) WITHOUT ROWID";
const KEY = /^[\w.:-]{1,128}$/;
/** A report is sent again within minutes; its key is kept past the midnight in between. */
const KEY_KEPT_MS = 48 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
/** No one call costs this much; a bigger number is a mistake, not a spend. */
const MAX_MICRO_USD = 1_000_000_000;

/** When the Eastern day `now` is in ends: midnight there always falls on a whole hour UTC. */
export function dayEnds(now) {
  const today = spendDay(now);
  let at = (Math.floor(now / HOUR_MS) + 1) * HOUR_MS;
  while (spendDay(at) === today) at += HOUR_MS;
  return at;
}

/** `{usd, day}` for the bot with card id `bot`; 0 when it spent nothing, and a throw when it can't be read. */
export function botSpentToday(sql, bot, now = Date.now()) {
  sql.exec(SCHEMA);
  const day = spendDay(now);
  const [row] = sql.exec("SELECT micro_usd FROM ws_bot_spend WHERE bot = ? AND day = ?", bot, day).toArray();
  return { usd: (row?.micro_usd ?? 0) / 1e6, day };
}

/** Whether `key` is new for this bot, and kept from now on. */
function firstTime(sql, bot, key, now) {
  sql.exec(KEYS_SCHEMA);
  sql.exec("DELETE FROM ws_bot_spend_keys WHERE bot = ? AND at < ?", bot, now - KEY_KEPT_MS);
  if (sql.exec("SELECT key FROM ws_bot_spend_keys WHERE bot = ? AND key = ?", bot, key).toArray().length > 0) return false;
  sql.exec("INSERT INTO ws_bot_spend_keys (bot, key, at) VALUES (?, ?, ?)", bot, key, now);
  return true;
}

export function addSpend(sql, bot, microUsd, now) {
  sql.exec(SCHEMA);
  const day = spendDay(now);
  // Only today is ever asked for, so the days before go as the next one starts.
  sql.exec("DELETE FROM ws_bot_spend WHERE bot = ? AND day <> ?", bot, day);
  sql.exec("INSERT INTO ws_bot_spend (bot, day, micro_usd) VALUES (?, ?, ?) ON CONFLICT (bot, day) DO UPDATE SET micro_usd = micro_usd + excluded.micro_usd", bot, day, microUsd);
}

/** A bot deleted for good keeps no count. */
export function dropBotSpend(sql, bot) {
  sql.exec(SCHEMA);
  sql.exec("DELETE FROM ws_bot_spend WHERE bot = ?", bot);
  sql.exec(KEYS_SCHEMA);
  sql.exec("DELETE FROM ws_bot_spend_keys WHERE bot = ?", bot);
}

const isMicroUsd = (value) => Number.isSafeInteger(value) && value >= 0 && value <= MAX_MICRO_USD;

/** The answer on its projects' count. The bot's own, which its limit is held to, is kept whatever happens to it. */
function countUse({ sql, facts }, bot, { use: said, microUsd }, now) {
  try {
    // A box says its projects by folder, its own dollars and which run it is; a computer's run is known by its row.
    const use = Array.isArray(said?.named) ? { ...said, projects: projectsOf(facts, said.named) } : said;
    if (!isUse(use)) throw new TypeError("not a use");
    const usd = use.microUsd ?? microUsd;
    if (!isMicroUsd(usd) || (use.run !== undefined && !(typeof use.run === "string" && KEY.test(`run:${use.run}`)))) throw new TypeError("not a use");
    if (use.run !== undefined && firstTime(sql, bot, `run:${use.run}`, now)) addRun(sql, { kind: use.part, projects: use.projects }, now, bot);
    addUse(sql, use, usd, now, bot);
  } catch (error) {
    console.log(JSON.stringify({ event: "project_use_uncounted", reason: String(error?.name ?? "Error") }));
  }
}

/**
 * What of a report was really paid for. A bot running on Tex spends the workspace's own allowance. A box names its
 * answer's dollars, paid when its card bills to a key; a lent computer says so itself, by the login the answer was sent with.
 */
function paidMicroUsd({ own, use, microUsd }, props) {
  if (own !== true) return microUsd;
  if (use?.microUsd !== undefined) return paidByKey(props) && isMicroUsd(use.microUsd) ? use.microUsd : 0;
  return use?.paid === true ? microUsd : 0;
}

/** One of the two ops, only for a member's call and only where the notes live in this object. */
/** The raw stored home (`bucket`, `dual`, `object`), or null when unreadable/missing: never silently treated as a bucket. */
function storedHome(store) {
  try {
    const row = store.sql?.exec("SELECT value FROM ws_meta WHERE name = 'home'")?.toArray?.()[0];
    return typeof row?.value === "string" ? row.value : null;
  } catch {
    return null;
  }
}

export function serveBotSpend(store, op, fields, judge, now = Date.now()) {
  // Only an explicit bucket workspace (notes not in its object) has no total. Dual, object, missing or unreadable home
  // must not silently read as "no cap": they fail closed.
  if (store.rows.home() !== HOMES.OBJECT) {
    return storedHome(store) === HOMES.BUCKET ? { served: false, reason: "no_object" } : { served: false };
  }
  if (fields.audience !== "member" || judge.clearance === null) return { served: false };
  if (op === BOT_SPEND_OPS.FLASH) return flashCharge(store, fields, judge, now, { botSpentToday, addSpend, isMicroUsd });
  if (op === BOT_SPEND_OPS.ADD && !isMicroUsd(fields.microUsd)) return { served: false };
  if (fields.key !== undefined && !(typeof fields.key === "string" && KEY.test(fields.key))) return { served: false };
  const held = openStore(store, fields, judge);
  if (held === null) return { served: true, bot: null };
  if (op === BOT_SPEND_OPS.ADD) {
    store.transact(() => {
      if (fields.key !== undefined && !firstTime(store.sql, held.bot, fields.key, now)) return;
      // Before addSpend so a brand-new table's seed does not count this answer's own row twice.
      // Before the projects' count, which may drop a report: money paid is counted whatever it was for.
      addToTotal(store.sql, paidMicroUsd(fields, held.props), now, () => paidBotIds(store), () => allBotsPaid(store));
      addSpend(store.sql, held.bot, fields.microUsd, now);
      if (fields.own === true && fields.use !== undefined) countUse(store, held.bot, fields, now);
    });
    return { served: true, bot: held.bot, usd: botSpentToday(store.sql, held.bot, now).usd };
  }
  const { usd } = botSpentToday(store.sql, held.bot, now);
  // Today's raise counts, and so does the one run a person's urgent line started past the limit.
  const { usd: limitUsd, until, exempt } = botDayLimit(store.sql, held.bot, held.props, now, fields.run ?? null);
  // The gateway asks for the bots' total by name. A bot on Tex's own models is held to it, and one on a computer never is
  // (`texLimits.js`), so neither its answers nor anybody else's wait on a total that can't be read.
  const onTex = fields.own !== true && cardOnOurModels({ props: held.props });
  const total = onTex || fields.total === true ? totalToday(store, now) : null;
  const spentOut = onTex && total !== null && total.leftUsd <= 0;
  let agentCacheFloor;
  if (fields.own === true && fields.box === true) {
    try { agentCacheFloor = store.areaRoutines?.bots?.agentCacheFloor?.(); }
    catch { /* A cache setting is optional and cannot block access to the spend ledger. */ }
  }
  return { ...(agentCacheFloor == null ? {} : { agentCacheFloor }), served: true, bot: held.bot, usd, limitUsd, until, over: (usd >= limitUsd || spentOut) && !exempt, total };
}

/** The calls about a bot's own rows, its store (`botStores.js`) and its spend, as `serve.js` hands them on. */
export const isBotRowsOp = (op) => isBotStoreOp(op) || isBotSpendOp(op);
export async function serveBotRows(store, op, fields, judge) {
  if (!isBotSpendOp(op)) return serveBotStores(store, op, fields, judge);
  const answer = serveBotSpend(store, op, fields, judge);
  if (op === BOT_SPEND_OPS.FLASH && answer.cacheStop) {
    try { await stopAgent(store, fields.runId, answer.cacheStop); }
    catch { console.log(JSON.stringify({ event: "agent_stop_undelivered", runId: fields.runId })); }
  }
  return answer;
}
