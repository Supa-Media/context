// A trusted sender stages one direct assignment before the Markdown save. Only a
// matching delivered line activates it. Never infer an incident from prose, a
// project priority, or a copied thread ID. Everything is workspace-local.
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const first = (cursor) => cursor.toArray()[0];

const initialized = new WeakSet();
function init(sql) {
  if (initialized.has(sql)) return;
  sql.exec(
    "CREATE TABLE IF NOT EXISTS ws_mail_urgency (path TEXT, sender TEXT, recipient TEXT, stamp TEXT, incident TEXT, origin INTEGER, created INTEGER, expires INTEGER, thread TEXT, PRIMARY KEY(path, sender, recipient, stamp))",
  );
  sql.exec("CREATE INDEX IF NOT EXISTS ws_mail_urgency_origin ON ws_mail_urgency(sender, origin, created)");
  sql.exec("CREATE INDEX IF NOT EXISTS ws_mail_urgency_created ON ws_mail_urgency(created)");
  sql.exec("CREATE INDEX IF NOT EXISTS ws_mail_urgency_recipient ON ws_mail_urgency(recipient, expires)");
  initialized.add(sql);
}

const refused = (reason) => ({ ok: false, reason });

/** Called only by the authenticated mail operation. Quota counts root reservations, including failed saves. */
export function stageUrgency(sql, { path, sender, to, at, reason, urgentFrom, human = false }, now = Date.now(), limit = 3) {
  if (![path, sender, to, at].every((s) => typeof s === "string" && s.trim()) || to === "everyone" || sender === to)
    return refused("Urgency requires a direct assignment.");
  const stamp = Date.parse(at);
  if (!Number.isFinite(stamp) || Math.abs(now - stamp) > 60_000) return refused("The send time is stale.");
  init(sql);
  sql.exec("DELETE FROM ws_mail_urgency WHERE created <= ?", now - DAY);
  const existing = first(sql.exec("SELECT expires FROM ws_mail_urgency WHERE path=? AND sender=? AND recipient=? AND stamp=?", path, sender, to, at));
  if (existing) return existing.expires > now ? { ok: true } : refused("This incident ended.");
  let incident,
    expires = now + HOUR;
  if (urgentFrom) {
    if (!urgentFrom.note || !urgentFrom.thread || typeof urgentFrom.note !== "string" || typeof urgentFrom.thread !== "string")
      return refused("Give the parent note and thread.");
    const parent = first(
      sql.exec(
        "SELECT incident, expires FROM ws_mail_urgency WHERE path=? AND thread=? AND recipient=? AND expires>? ORDER BY created DESC LIMIT 1",
        urgentFrom.note,
        urgentFrom.thread,
        sender,
        now,
      ),
    );
    if (!parent) return refused("No active urgent assignment here for this sender.");
    ({ incident, expires } = parent);
  } else {
    if (!human) {
      if (typeof reason !== "string" || !reason.trim() || reason.length > 160) return refused("Give a short reason for the escalation.");
      const { used } = first(sql.exec("SELECT COUNT(*) AS used FROM ws_mail_urgency WHERE sender=? AND origin=1 AND created>?", sender, now - DAY));
      if (used >= (Number.isInteger(limit) && limit >= 0 ? limit : 3)) return refused("Daily urgent escalation limit reached.");
    }
    incident = crypto.randomUUID();
  }
  sql.exec(
    "INSERT INTO ws_mail_urgency(path,sender,recipient,stamp,incident,origin,created,expires) VALUES(?,?,?,?,?,?,?,?)",
    path,
    sender,
    to,
    at,
    incident,
    urgentFrom ? 0 : human ? 2 : 1,
    now,
    expires,
  );
  return { ok: true };
}

export function activateUrgency(sql, path, line, bot, now) {
  if (line.to !== bot || !line.thread || !["ask", "interrupt"].includes(line.mailKind)) return false;
  init(sql);
  const keys = [path, line.from, bot, line.at];
  const row = first(sql.exec("SELECT expires, thread FROM ws_mail_urgency WHERE path=? AND sender=? AND recipient=? AND stamp=?", ...keys));
  if (!row || row.expires <= now || row.thread != null) return false;
  sql.exec("UPDATE ws_mail_urgency SET thread=? WHERE path=? AND sender=? AND recipient=? AND stamp=?", line.thread, ...keys);
  return true;
}

export function closeUrgency(sql, path, thread) {
  if (!thread) return;
  init(sql);
  // A child can finish independently. Closing the incident root revokes every descendant.
  sql.exec(
    "UPDATE ws_mail_urgency SET expires=0 WHERE incident IN (SELECT incident FROM ws_mail_urgency WHERE path=? AND thread=? AND origin<>0) OR (path=? AND thread=?)",
    path,
    thread,
    path,
    thread,
  );
}

/** Annotate only the caller's already-filtered mail. No parent path, origin or reason crosses the boundary. */
export function markUrgent(sql, bot, items, now) {
  if (!items.some((item) => item.kind === "mail")) return items;
  init(sql);
  const rows = sql.exec("SELECT path, thread FROM ws_mail_urgency WHERE recipient=? AND expires>? AND thread IS NOT NULL", bot, now).toArray();
  const keys = new Set(rows.map(({ path, thread }) => JSON.stringify([path, thread])));
  return items.map((item) => (item.kind === "mail" && keys.has(JSON.stringify([item.note, item.thread])) ? { ...item, urgency: "urgent" } : item));
}
