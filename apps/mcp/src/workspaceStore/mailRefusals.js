/**
 * EVERY LINE A BOT FILED IN AGENT MAIL, AND WHAT BECAME OF IT (`projects/mail-threading/about.md`, draft 3 §5 and §6).
 * Kept in the workspace's own object, one row per send by a bound bot or helper to a note in a mail folder: whether it
 * was filed in a thread, refused for having neither topic nor thread, or (during the dry run, `THREADS_ENFORCED` off)
 * sent anyway although launch would refuse it. Two readings come from it:
 *
 * - the dry run's tally, per sender and client: every scripted sender must be at zero before launch;
 * - the first-retry fix rate (`data/metrics/mail-first-retry-fix.md`): a refusal is fixed when the same sender's next
 *   line in the same note, within `RETRY_WINDOW_MS`, is filed; refused again, it is not.
 *
 * Agent mail v2's dry run (changes 1 and 3, `projects/agent-mail-v2/doc.md`) rides the same rows: `unnamed` marks a
 * new ask that named no reader, `unbound` a send from a connection bound as several bots that named none. Each is 1
 * on a line launch would refuse for it, so the tally shows every scripted sender still at fault before enforcement.
 *
 * No words of any line are kept: who sent, from which client, to which note (its row id, so a rename or a move keeps
 * the history and a reader is judged by the note as it is now), when, and the outcome. Disposable: losing it loses only
 * the tally. Rows older than `KEEP_MS` are dropped as new ones come.
 */

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS ws_mail_filed (id INTEGER PRIMARY KEY AUTOINCREMENT, note TEXT NOT NULL, sender TEXT NOT NULL, client TEXT, outcome TEXT NOT NULL, retry TEXT, at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS ws_mail_filed_by_note_sender ON ws_mail_filed (note, sender, at)`,
  `CREATE INDEX IF NOT EXISTS ws_mail_filed_by_at ON ws_mail_filed (at)`,
];

/** What became of one line. */
export const OUTCOMES = Object.freeze(["filed", "refused", "would_refuse"]);
/** A refusal's next send by the same sender in the same note counts as its retry when it comes this soon. */
export const RETRY_WINDOW_MS = 30 * 60 * 1000;
/** How long a row is kept: long enough for a metric's week and the dry run before it. */
export const KEEP_MS = 35 * 24 * 60 * 60 * 1000;
/** The most rows one tally answers with. */
export const MAX_TALLY = 500;

const NAME = /^[a-z0-9][a-z0-9-]{0,79}$/;
const isKey = (value) => typeof value === "string" && value.length > 0 && value.length <= 300;
const isClient = (value) => typeof value === "string" && value.length > 0 && value.length <= 120;
const rowsOf = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** The ledger over a Durable Object's `sql`. `now` is a clock, for the tests. */
export function mailRefusals(sql, { now = () => Date.now() } = {}) {
  let ready = false;
  const schema = () => {
    if (ready) return;
    for (const statement of SCHEMA) sql.exec(statement);
    const columns = rowsOf(sql.exec("SELECT name FROM pragma_table_info('ws_mail_filed')")).map((column) => column.name);
    if (!columns.includes("unnamed")) sql.exec("ALTER TABLE ws_mail_filed ADD COLUMN unnamed INTEGER NOT NULL DEFAULT 0");
    if (!columns.includes("unbound")) sql.exec("ALTER TABLE ws_mail_filed ADD COLUMN unbound INTEGER NOT NULL DEFAULT 0");
    ready = true;
  };
  return {
    /**
     * One send by `sender` to `note` (its row id). A pending refusal by the same sender in the same note, inside the
     * retry window, is settled by this send: `fixed` when it was filed, `again` when it was refused. Returns false
     * for a record it refuses to keep, so a malformed one never fails the send it rides on.
     */
    record(note, { sender, client = null, outcome, unnamed = false, unbound = false }) {
      if (!isKey(note) || typeof sender !== "string" || !NAME.test(sender) || !OUTCOMES.includes(outcome)) return false;
      if (client !== null && !isClient(client)) return false;
      schema();
      const at = now();
      sql.exec("DELETE FROM ws_mail_filed WHERE at < ?", at - KEEP_MS);
      const pending = rowsOf(
        sql.exec("SELECT id FROM ws_mail_filed WHERE note = ? AND sender = ? AND outcome = 'refused' AND retry IS NULL AND at >= ? ORDER BY at DESC, id DESC LIMIT 1", note, sender, at - RETRY_WINDOW_MS),
      )[0];
      if (pending) sql.exec("UPDATE ws_mail_filed SET retry = ? WHERE id = ?", outcome === "filed" ? "fixed" : "again", pending.id);
      sql.exec("INSERT INTO ws_mail_filed (note, sender, client, outcome, retry, at, unnamed, unbound) VALUES (?, ?, ?, ?, NULL, ?, ?, ?)", note, sender, client, outcome, at, unnamed === true ? 1 : 0, unbound === true ? 1 : 0);
      return true;
    },

    /**
     * Sends since `since` (ms), per note, sender and client: `{note, sender, client, filed, refused, wouldRefuse,
     * unnamed, unbound, fixed, again, lastAt}`, most refusals first. The caller keeps only the notes its reader may see.
     */
    tally(since) {
      schema();
      const from = Number.isFinite(since) ? since : now() - KEEP_MS;
      return rowsOf(
        sql.exec(
          `SELECT note, sender, client,
             SUM(outcome = 'filed') AS filed, SUM(outcome = 'refused') AS refused, SUM(outcome = 'would_refuse') AS would_refuse,
             SUM(unnamed) AS unnamed, SUM(unbound) AS unbound,
             SUM(retry = 'fixed') AS fixed, SUM(retry = 'again') AS again, MAX(at) AS last_at
           FROM ws_mail_filed WHERE at >= ? GROUP BY note, sender, client
           ORDER BY (SUM(outcome = 'refused') + SUM(outcome = 'would_refuse') + SUM(unnamed) + SUM(unbound)) DESC, MAX(at) DESC LIMIT ?`,
          from,
          MAX_TALLY,
        ),
      ).map((row) => ({
        note: row.note,
        sender: row.sender,
        client: row.client ?? null,
        filed: Number(row.filed) || 0,
        refused: Number(row.refused) || 0,
        wouldRefuse: Number(row.would_refuse) || 0,
        unnamed: Number(row.unnamed) || 0,
        unbound: Number(row.unbound) || 0,
        fixed: Number(row.fixed) || 0,
        again: Number(row.again) || 0,
        lastAt: new Date(Number(row.last_at)).toISOString(),
      }));
    },
  };
}
