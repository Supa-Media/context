/**
 * Asks opened again after someone closed them (SUPA-292): `ws_ask_reopens`, one row per reopen, kept as long as the ask.
 *
 * A reopen takes the close's receipt off the ask, so what the receipt said (who closed it, for whom, when, why, by which
 * rule) is copied here: Closed for you still shows that close and who pushed back, and a standing rule that is reopened
 * again and again can be stopped (`reopensOfRule`).
 *
 * `obligation` is the ask's obligation id (a thread that waited with none is given one as it is opened again). `by` and
 * `closed_by` are a bot's mail name, a person's account id or their `@handle`;
 * `signed` and `closed_signed` are the name each act was signed with, for a person no position here names. The one thing kept in a person's own
 * words is the reason each gave, as the receipt keeps its own.
 */

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS ws_ask_reopens (
     id INTEGER PRIMARY KEY, obligation TEXT NOT NULL, by TEXT NOT NULL, signed TEXT, reason TEXT, at INTEGER NOT NULL,
     closed_by TEXT NOT NULL, closed_signed TEXT, closed_for TEXT, closed_at INTEGER NOT NULL, close_reason TEXT, rule TEXT, rule_name TEXT
   )`,
  "CREATE INDEX IF NOT EXISTS ws_ask_reopens_ask ON ws_ask_reopens (obligation, at)",
  "CREATE INDEX IF NOT EXISTS ws_ask_reopens_rule ON ws_ask_reopens (rule, at) WHERE rule IS NOT NULL",
  "CREATE INDEX IF NOT EXISTS ws_ask_reopens_at ON ws_ask_reopens (at)",
];
const made = new WeakSet();

/** The table, made once per object SQL. */
export function readyReopens(sql) {
  if (made.has(sql)) return;
  for (const statement of STATEMENTS) sql.exec(statement);
  made.add(sql);
}

/** The name a close was signed with: kept with its receipt, or its own line's in the mail thread. */
export function signerOf(sql, noteId, receipt) {
  if (typeof receipt.signed === "string") return receipt.signed;
  return receipt.line_at == null ? null : (all(sql.exec("SELECT sender FROM ws_mail_messages WHERE id = ?", `${noteId}:${receipt.line_at}`))[0]?.sender ?? null);
}

/** Keeps one reopen and the close it undid. */
export function noteReopen(sql, { obligation, by, signed = null, reason = null, at, closed }) {
  readyReopens(sql);
  sql.exec(
    "INSERT INTO ws_ask_reopens (obligation, by, signed, reason, at, closed_by, closed_signed, closed_for, closed_at, close_reason, rule, rule_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    obligation, by, signed, reason, at, closed.by, closed.signed ?? null, closed.forWhom ?? null, closed.at, closed.reason ?? null, closed.rule ?? null, closed.ruleName ?? null,
  );
}

/** The last reopen of each ask since `since`, newest first. */
export function lastReopens(sql, since) {
  readyReopens(sql);
  return all(sql.exec("SELECT r.* FROM ws_ask_reopens r WHERE r.at > ? AND NOT EXISTS (SELECT 1 FROM ws_ask_reopens n WHERE n.obligation = r.obligation AND n.id > r.id) ORDER BY r.at DESC", since));
}

/** How many asks closed by `rule` (its note id) have been opened again since `since`. */
export function reopensOfRule(sql, rule, since = 0) {
  readyReopens(sql);
  return Number(all(sql.exec("SELECT COUNT(*) AS n FROM ws_ask_reopens WHERE rule = ? AND at > ?", rule, since))[0]?.n ?? 0);
}

/** Forgets the reopens older than `before`. */
export function pruneReopens(sql, before) {
  readyReopens(sql);
  sql.exec("DELETE FROM ws_ask_reopens WHERE at < ?", before);
}
