/**
 * A person's own mail line, vouched for by the gateway (SUPA-228 Step 0 follow-up: "a person's own reply to their
 * role mail counts as the receipt").
 *
 * A mail line names its writer only by a mail name, which anyone may pick, and a position's person is named in the
 * chart by account id (`decisionSigner.js`: "never infer a seat from a display name"). So the gateway, which knows the
 * account behind the connection, stages each line a person sends from their own connection here before the save
 * (`ws.mail.person`), the way an urgent wake is staged (`mailUrgency.js`). When the save lands, the same note, mail
 * name and time take the staged account (`take`), and only then may the line clear what that person's position owes.
 *
 * Keeps ids, mail names and times only, never a line's words, for a day at most.
 */
const DAY = 24 * 60 * 60 * 1000;
/** A staged line whose send time is further than this from the object's clock is refused, as an urgent wake is. */
const STALE_MS = 60_000;
const ACCOUNT = /^[A-Za-z0-9_-]{1,128}$/;

const made = new WeakSet();
function init(sql) {
  if (made.has(sql)) return;
  sql.exec("CREATE TABLE IF NOT EXISTS ws_mail_person_lines (note_id TEXT NOT NULL, sender TEXT NOT NULL, stamp TEXT NOT NULL, account TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(note_id, sender, stamp))");
  sql.exec("CREATE INDEX IF NOT EXISTS ws_mail_person_lines_created ON ws_mail_person_lines (created)");
  made.add(sql);
}

const text = (value, max) => typeof value === "string" && value.trim() !== "" && value.length <= max;

/** Stage one line a person is about to save. Called only by the authenticated mail op; true when kept. */
export function stagePersonLine(sql, { noteId, sender, at, account }, now = Date.now()) {
  if (!text(noteId, 128) || !text(sender, 256) || !text(at, 64) || typeof account !== "string" || !ACCOUNT.test(account)) return false;
  const stamp = Date.parse(at);
  if (!Number.isFinite(stamp) || Math.abs(now - stamp) > STALE_MS) return false;
  init(sql);
  sql.exec("DELETE FROM ws_mail_person_lines WHERE created <= ?", now - DAY);
  sql.exec(
    "INSERT INTO ws_mail_person_lines (note_id, sender, stamp, account, created) VALUES (?, ?, ?, ?, ?) ON CONFLICT(note_id, sender, stamp) DO NOTHING",
    noteId, sender, at, account, now,
  );
  return true;
}

/** The account that staged this exact line (note, mail name, time), or null. A line is taken once. */
export function takePersonLine(sql, noteId, line) {
  if (typeof line?.from !== "string" || typeof line.at !== "string") return null;
  init(sql);
  const row = sql.exec("SELECT account FROM ws_mail_person_lines WHERE note_id = ? AND sender = ? AND stamp = ?", noteId, line.from, line.at).toArray()[0];
  if (!row) return null;
  sql.exec("DELETE FROM ws_mail_person_lines WHERE note_id = ? AND sender = ? AND stamp = ?", noteId, line.from, line.at);
  return row.account;
}
