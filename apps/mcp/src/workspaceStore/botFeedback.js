/**
 * Peer kudos and critiques between bots (`projects/bot-scorecard`, Seyi's spec of 2026-12-01: "Allow bots to give one
 * kudos or critique per recipient per day. Require a concise reason and supporting evidence. Feedback should be
 * voluntary, never a quota. Peer feedback must be visible to authorized humans but inaccessible to AI, including
 * through MCP and search. Bots should not be able to see their own ratings or those of other bots").
 *
 * Billy's defaults for Product, the same day: a New York calendar day, one item per pair per day (a kudos or a
 * critique, not both), bots only, display only (nobody is told).
 *
 * Kept in a table of the workspace object, never in a note, so no read, search, fetch or export path an agent holds
 * reaches it. A bot gives one through `write { action: "mail", path: <evidence note>, args: { kudos | critique } }`
 * (`tools/notes/mailFeedback.js`) and is told only that it was kept. Its one reader is the Context app's
 * `/files/area-routines`, for a person who may change this workspace (`http/areaRoutinesRoute.js`).
 *
 * What it keeps: who gave it to whom, the kind, the reason the giver wrote (at most `MAX_FEEDBACK_REASON`), the
 * evidence note's path and an optional link, the day and the time.
 */

export const FEEDBACK_KINDS = Object.freeze(["kudos", "critique"]);
export const MAX_FEEDBACK_REASON = 280;
export const MAX_FEEDBACK_LINK = 512;
/** Feedback older than this goes. */
export const FEEDBACK_KEPT_MS = 400 * 24 * 60 * 60 * 1000;
/** The most one read hands back. */
export const MAX_FEEDBACK_READ = 1000;
export const FEEDBACK_ZONE = "America/New_York";

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_bot_feedback (giver TEXT NOT NULL, recipient TEXT NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, reason TEXT NOT NULL, evidence TEXT NOT NULL, link TEXT, at INTEGER NOT NULL, PRIMARY KEY (giver, recipient, day))",
  "CREATE INDEX IF NOT EXISTS ws_bot_feedback_recipient ON ws_bot_feedback (recipient, at)",
];

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

function dayIn(at, zone) {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
  } catch {
    return new Date(at).toISOString().slice(0, 10);
  }
}

/**
 * `{give, list}` over the object's SQL. Names are mail names, already resolved to bot cards by the caller.
 *
 * @param {any} sql
 * @param {{now?: () => number, zone?: string}} deps
 */
export function botFeedback(sql, { now = Date.now, zone = FEEDBACK_ZONE } = {}) {
  for (const statement of SCHEMA) sql.exec(statement);
  let writes = 0;

  return {
    /**
     * One kudos or critique. `{given: true, day}`, or `{given: false, why}`: "self", "invalid", or "already" when this
     * giver already gave this recipient one today (either kind).
     */
    give({ giver, recipient, kind, reason, evidence, link = null, at = now() }) {
      if (typeof giver !== "string" || giver === "" || typeof recipient !== "string" || recipient === "") return { given: false, why: "invalid" };
      if (giver === recipient) return { given: false, why: "self" };
      if (!FEEDBACK_KINDS.includes(kind)) return { given: false, why: "invalid" };
      const said = typeof reason === "string" ? reason.trim() : "";
      if (said === "" || said.length > MAX_FEEDBACK_REASON) return { given: false, why: "invalid" };
      if (typeof evidence !== "string" || evidence === "") return { given: false, why: "invalid" };
      const when = Number.isFinite(at) ? Math.min(at, now()) : now();
      const day = dayIn(when, zone);
      if (all(sql.exec("SELECT 1 AS hit FROM ws_bot_feedback WHERE giver = ? AND recipient = ? AND day = ?", giver, recipient, day)).length > 0) return { given: false, why: "already" };
      const url = typeof link === "string" && link.trim() !== "" ? link.trim().slice(0, MAX_FEEDBACK_LINK) : null;
      sql.exec("INSERT INTO ws_bot_feedback (giver, recipient, day, kind, reason, evidence, link, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", giver, recipient, day, kind, said, evidence, url, when);
      if ((writes += 1) % 100 === 1) sql.exec("DELETE FROM ws_bot_feedback WHERE at < ?", now() - FEEDBACK_KEPT_MS);
      return { given: true, day };
    },

    /** Everything given since `since` (ms), newest first, as `sees` lets the reader read its evidence note. */
    list({ since = 0, sees = () => true } = {}) {
      return all(sql.exec("SELECT * FROM ws_bot_feedback WHERE at >= ? ORDER BY at DESC, rowid DESC LIMIT ?", since, MAX_FEEDBACK_READ))
        .filter((row) => sees(row.evidence))
        .map((row) => ({ giver: row.giver, recipient: row.recipient, day: row.day, kind: row.kind, reason: row.reason, evidence: row.evidence, link: row.link ?? null, at: Number(row.at) }));
    },
  };
}
