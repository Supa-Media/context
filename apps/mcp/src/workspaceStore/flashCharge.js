/**
 * One row per dispatch, scoped by the workspace object. A stopped Worker leaves
 * a pending row. Distinct operations share the same posted-only limits even
 * on one card. Settlement counts on its Eastern day.
 */
import { trackHelper } from "./helperCache.js";
import { openStore } from "./botStores.js";
import { addToTotal, totalToday } from "./botsTotal.js";
import { userOfHandle } from "./commentReach.js";
import { hasTable } from "./hasTable.js";
import { standing } from "./loginRuns.js";
import { addUse, isUse } from "./projectUse.js";
import { botDayLimit } from "./texLimits.js";

const TABLE = `CREATE TABLE IF NOT EXISTS ws_flash_charges (
  run TEXT NOT NULL, nonce TEXT NOT NULL, bot TEXT NOT NULL, owner TEXT NOT NULL,
  version TEXT NOT NULL, attribution TEXT NOT NULL, started INTEGER NOT NULL,
  status TEXT NOT NULL, micro_usd INTEGER, finished INTEGER,
  PRIMARY KEY (run, nonce)
) WITHOUT ROWID`;
const OPEN = "status IN ('pending','ambiguous')";
const refused = { served: false };

function start(store, fields, judge, now, botSpentToday) {
  const { sql, machines } = store;
  const { runId, nonce, cardId, ownerId, version, grantHash, bot, handles } = fields;
  if (store.marks?.behind()) return refused;
  const machineId = machines.run(runId)?.machineId;
  const run = machineId && standing(machines, { machineId, runId });
  if (!run?.flash || run.cardId !== cardId || run.ownerId !== ownerId || run.version !== version || run.grantHash !== grantHash || run.bot !== bot) return refused;
  const handle = "@" + run.owner;
  if (handles?.length !== 1 || handles[0] !== handle || !machines.logins.isMember(ownerId) || userOfHandle(store, store.commentPings, handle) !== ownerId) return refused;
  const held = openStore(store, fields, judge);
  if (!held || held.bot !== cardId || held.props.billing !== run.flash || !run.cardEtag || store.objects.head(`notes/${cardId}.md`)?.etag !== run.cardEtag) return refused;

  const blocked = { served: true, bot: cardId, accepted: false };
  const limit = botDayLimit(sql, cardId, held.props, now);
  if (botSpentToday(sql, cardId, now).usd >= limit.usd || totalToday(store, now)?.leftUsd <= 0) return blocked;
  sql.exec("INSERT INTO ws_flash_charges (run, nonce, bot, owner, version, attribution, started, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')",
    runId, nonce, cardId, ownerId, version, JSON.stringify(run.use), now);
  return { served: true, bot: cardId, accepted: true };
}

/** No live run, card lookup or approval is needed to finish a charge already incurred. */
export function flashCharge(store, fields, judge, now, { botSpentToday, addSpend, isMicroUsd }) {
  const { sql } = store;
  const { act, runId, nonce, cardId, ownerId, version, microUsd, tokens } = fields;
  if (fields.own !== true || !/^[\w-]{1,64}$/.test(runId ?? "") || !/^[\w-]{22}$/.test(nonce ?? "")) return refused;
  return store.transact(() => {
    sql.exec(TABLE);
    // Retire only the old card lock. The (run, nonce) primary key still prevents replay.
    // Keep the name so older Workers cannot recreate the unique index during rollback.
    const indexes = sql.exec("PRAGMA index_list('ws_flash_charges')").toArray();
    if (indexes.some((i) => i.name === "ws_flash_unresolved" && i.unique)) sql.exec("DROP INDEX ws_flash_unresolved");
    sql.exec(`CREATE INDEX IF NOT EXISTS ws_flash_unresolved ON ws_flash_charges(bot, status, started) WHERE ${OPEN}`);
    const [row] = sql.exec("SELECT * FROM ws_flash_charges WHERE run = ? AND nonce = ?", runId, nonce).toArray();
    if (!row) return act === "begin" ? start(store, fields, judge, now, botSpentToday) : refused;
    if (row.bot !== cardId || row.owner !== ownerId || row.version !== version) return refused;
    const reply = { served: true, bot: row.bot };
    if (act === "begin") return { ...reply, accepted: false, conflict: runId, status: row.status };
    if (row.status === "settled") return { ...reply, status: row.status, microUsd: row.micro_usd };
    if (row.status === "cancelled") return { ...reply, status: row.status };
    if (act === "settle") {
      const { fresh, cacheWrite, cacheRead, output } = tokens ?? {};
      const use = { ...JSON.parse(row.attribution), fresh, cacheWrite, cacheRead, output };
      if (!isUse(use) || !isMicroUsd(microUsd) || microUsd <= 0) return refused;
      // The total was seeded during admission. Both counts and the receipt commit together.
      addToTotal(sql, microUsd, now);
      addSpend(sql, row.bot, microUsd, now);
      addUse(sql, use, microUsd, now, row.bot);
      sql.exec("UPDATE ws_flash_charges SET status = 'settled', micro_usd = ?, finished = ? WHERE run = ? AND nonce = ?", microUsd, now, runId, nonce);
      let cacheStop;
      try { cacheStop = trackHelper(store, runId, use); }
      catch { console.log(JSON.stringify({ event: "helper_cache_unavailable", runId })); }
      return { ...reply, status: "settled", microUsd, ...(cacheStop ? { cacheStop } : {}) };
    }
    if (act !== "ambiguous" && !(act === "cancel" && row.status === "pending")) return refused;
    const status = act === "cancel" ? "cancelled" : "ambiguous";
    if (status === "ambiguous" && row.status === "pending") {
      const { cause, http, fingerprint } = fields;
      // Evidence is optional. Failure must never undo the durable hold.
      try {
        sql.exec("CREATE TABLE IF NOT EXISTS ws_flash_evidence (run TEXT NOT NULL, nonce TEXT NOT NULL, cause TEXT, http INTEGER, fingerprint TEXT, PRIMARY KEY (run, nonce)) WITHOUT ROWID");
        sql.exec("INSERT OR IGNORE INTO ws_flash_evidence (run, nonce, cause, http, fingerprint) VALUES (?, ?, ?, ?, ?)", runId, nonce,
          ["network", "upstream", "incomplete", "settlement"].includes(cause) ? cause : null,
          Number.isInteger(http) && http >= 100 && http <= 599 ? http : null,
          typeof fingerprint === "string" && /^[0-9a-f]{64}$/.test(fingerprint) ? fingerprint : null);
      } catch { /* An older or full store can still report the original timestamps. */ }
    }
    if (row.status !== status) sql.exec("UPDATE ws_flash_charges SET status = ?, finished = ? WHERE run = ? AND nonce = ?", status, now, runId, nonce);
    return { ...reply, status };
  });
}

/** Owner diagnostics only. Never expose dispatch identifiers or create the ledger for a read. */
export function openFlashCharge(sql, cardId) {
  if (!cardId || !hasTable(sql, "ws_flash_charges")) return null;
  return sql.exec(`SELECT status FROM ws_flash_charges WHERE bot = ? AND ${OPEN} ORDER BY status, started, run, nonce LIMIT 1`, cardId).toArray()[0]?.status ?? null;
}

/** Timing is a search window, never proof of a charge. Return no internal dispatch identifiers. */
export function openFlashReceipt(sql, cardId, ownerId) {
  if (!cardId || !ownerId || !hasTable(sql, "ws_flash_charges")) return null;
  const [row] = sql.exec(`SELECT status, owner, started, finished, run, nonce FROM ws_flash_charges WHERE bot = ? AND ${OPEN} ORDER BY status, started, run, nonce LIMIT 1`, cardId).toArray();
  if (!row) return null;
  if (row.owner !== ownerId) return row.status;
  const info = { status: row.status, started: row.started, finished: row.finished };
  if (row.status !== "ambiguous" || !hasTable(sql, "ws_flash_evidence")) return info;
  const [details] = sql.exec("SELECT cause, http, fingerprint FROM ws_flash_evidence WHERE run = ? AND nonce = ?", row.run, row.nonce).toArray();
  return { ...info, ...details };
}
