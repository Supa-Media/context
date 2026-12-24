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

/** A position's address in mail, `role:pos-9`. */
export const isRoleAddress = (to) => typeof to === "string" && /^role:pos-[1-9]\d{0,5}$/.test(to);

/** A row's `origin`: a bot's own escalation, a person's connection, or a person typing in the Context app. */
const BOT = 1;
const PERSON = 2;
const TYPED = 3;

const refused = (reason) => ({ ok: false, reason });

/** Called only by the authenticated mail operation. Quota counts root reservations, including failed saves. */
export function stageUrgency(sql, { path, sender, to, at, reason, urgentFrom, human = false, typed = false }, now = Date.now(), limit = 3) {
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
    urgentFrom ? 0 : human ? (typed ? TYPED : PERSON) : BOT,
    now,
    expires,
  );
  return { ok: true };
}

/**
 * SUPA-267 rule 6: a person's urgent mail wakes a bot at most once a minute per (person, bot); inside that minute it
 * still ranks first (`markUrgent`) but rides the run already going or due ("coalesced"). The first
 * `HUMAN_WAKES_PER_DAY` a day per bot, across every person, may also start a run past the bot's daily spend limit
 * ("wake"). A later one starts a run just as soon, within that limit ("limited"): it used to wait for the batch
 * window, and on Dec 23, 2026 the owner's 31st message to one bot waited 6 minutes for its answer.
 */
export const HUMAN_WAKE_GAP_MS = 60_000;
export const HUMAN_WAKES_PER_DAY = 30;

const wakesMade = new WeakSet();
function initWakes(sql) {
  if (wakesMade.has(sql)) return;
  sql.exec("CREATE TABLE IF NOT EXISTS ws_mail_human_wakes (recipient TEXT NOT NULL, sender TEXT NOT NULL, at INTEGER NOT NULL)");
  sql.exec("CREATE INDEX IF NOT EXISTS ws_mail_human_wakes_recipient ON ws_mail_human_wakes(recipient, at)");
  sql.exec("CREATE INDEX IF NOT EXISTS ws_mail_human_wakes_at ON ws_mail_human_wakes(at)");
  // Only the last "limited" wake of each person and bot, for the minute's bound: kept apart, so they never use up the 30.
  sql.exec("CREATE TABLE IF NOT EXISTS ws_mail_human_limited (recipient TEXT NOT NULL, sender TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (recipient, sender))");
  wakesMade.add(sql);
}

/** "wake", "coalesced" or "limited" for one person's urgent line to `bot`; only a "wake" counts toward the 30. */
export function humanWake(sql, sender, bot, now) {
  initWakes(sql);
  sql.exec("DELETE FROM ws_mail_human_wakes WHERE at <= ?", now - DAY);
  const recent = first(sql.exec("SELECT COUNT(*) AS n FROM ws_mail_human_wakes WHERE recipient=? AND sender=? AND at>?", bot, sender, now - HUMAN_WAKE_GAP_MS));
  const limited = first(sql.exec("SELECT COUNT(*) AS n FROM ws_mail_human_limited WHERE recipient=? AND sender=? AND at>?", bot, sender, now - HUMAN_WAKE_GAP_MS));
  if (recent.n > 0 || limited.n > 0) return "coalesced";
  const today = first(sql.exec("SELECT COUNT(*) AS n FROM ws_mail_human_wakes WHERE recipient=? AND at>?", bot, now - DAY));
  if (today.n >= HUMAN_WAKES_PER_DAY) {
    sql.exec("INSERT INTO ws_mail_human_limited(recipient, sender, at) VALUES(?,?,?) ON CONFLICT(recipient, sender) DO UPDATE SET at=excluded.at", bot, sender, now);
    return "limited";
  }
  sql.exec("INSERT INTO ws_mail_human_wakes(recipient, sender, at) VALUES(?,?,?)", bot, sender, now);
  return "wake";
}

/**
 * The staged urgency this delivered line matches, activated once: `null` when none, else `{ human, typed?, wake }`. A bot's
 * escalation is always a wake, and only for an ask or interrupt. A person's (origin 2) may be a plain note too, since
 * every line a person sends a bot is urgent (SUPA-267 rule 2), and its wake is bounded by `humanWake`.
 *
 * A line to a position is staged under the position, since who holds it is settled only as the line is delivered; each
 * bot it is delivered to takes a row of its own from it, once.
 */
export function activateUrgency(sql, path, line, bot, now) {
  const role = isRoleAddress(line.to);
  if ((line.to !== bot && !role) || !line.thread || !["ask", "interrupt", "note"].includes(line.mailKind)) return null;
  init(sql);
  const keys = [path, line.from, bot, line.at];
  if (role)
    sql.exec(
      "INSERT INTO ws_mail_urgency(path,sender,recipient,stamp,incident,origin,created,expires) SELECT path,sender,?,stamp,incident,origin,created,expires FROM ws_mail_urgency WHERE path=? AND sender=? AND recipient=? AND stamp=? AND origin>=? ON CONFLICT DO NOTHING",
      bot, path, line.from, line.to, line.at, PERSON,
    );
  const row = first(sql.exec("SELECT expires, thread, origin FROM ws_mail_urgency WHERE path=? AND sender=? AND recipient=? AND stamp=?", ...keys));
  if (!row || row.expires <= now || row.thread != null) return null;
  const human = row.origin >= PERSON;
  if (!human && line.mailKind === "note") return null;
  sql.exec("UPDATE ws_mail_urgency SET thread=? WHERE path=? AND sender=? AND recipient=? AND stamp=?", line.thread, ...keys);
  return { human, ...(row.origin === TYPED ? { typed: true } : {}), wake: human ? humanWake(sql, String(line.from).toLowerCase(), bot, now) : "wake" };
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

/**
 * Whether `bot`'s ask in `path`'s `thread` is a person's line their own session staged (origin person or typed), still
 * live: what lets a wake say `urgent` and `sender_type: "human"` (GB-276) without trusting an `@handle` on the line.
 */
export function personUrgency(sql, bot, path, thread, now) {
  if (typeof path !== "string" || path === "" || typeof thread !== "string" || thread === "") return false;
  init(sql);
  return first(sql.exec("SELECT 1 AS n FROM ws_mail_urgency WHERE recipient=? AND path=? AND thread=? AND expires>? AND origin>=? LIMIT 1", bot, path, thread, now, PERSON))?.n === 1;
}
