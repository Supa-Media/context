/**
 * A person's phones that asked for alerts (SUPA-376, `docs/decisions/communications/phone-alerts.md`), kept in their
 * person object. A phone is kept under the alert address Expo gave it, with the sign-in it came from, so signing out
 * takes it away.
 *
 * - **Whose it is comes from the token, never the request.** Every call from the app carries the hash of its own token;
 *   this object finds the connection it holds for that hash, and the sign-in on it (`access.js` `signIn`).
 * - **A signed-out sign-in never comes back.** It is remembered longer than its last token can live, so a save that was
 *   on its way when the person signed out is refused.
 * - **A phone never outlives its sign-in.** Each is kept with the time its sign-in runs out, so alerts stop then even if
 *   the app is never opened again to find out.
 * - **An address is a secret.** Whoever has one can send to that phone, so no answer, listing or log line carries it.
 * - **An address that is over is deleted, not skipped.** The copy kept for Apple's answer (`phones_sent`) goes with its
 *   phone, and the object's alarm clears a phone whose time is up (`clear`), so neither waits for another alert.
 * - **What names this person elsewhere is listed here.** Each phone's one-way code (`phoneIndex.js`) outlives the phone,
 *   so this object keeps the codes it was ever named by, and the account's deletion takes each one back.
 *
 * Also here: the random id an alert carries instead of a link, and the thread it opens. An alert's payload passes
 * through Expo and Apple, and a link would show them the note's path.
 */

import { ACCESS_HOMES, AccessRowRefused } from "./access.js";

export const PHONES_OPS = Object.freeze({
  /** `{tokenHash, address, platform}` → `{saved}`. */
  SAVE: "person.phones.save",
  /** `{tokenHash, address}` → `{removed}`. */
  REMOVE: "person.phones.remove",
  /** `{tokenHash, address}` → `{saved}`: whether this phone is kept for whoever is signed in on it. */
  STATE: "person.phones.state",
  /** `{tokenHash, alert}` → `{opens: {workspaceId, slug, noteId, thread, kind} | null}`. */
  OPEN: "person.phones.open",
  /** `{signIn, at}` → `{removed}`, or `{all: true, at}` when the account goes. From the control plane. */
  SIGNED_OUT: "person.phones.signed_out",
  /** `{workspaceId, noteId, thread, kind, from, count, seenAt}` → `{sent, retry}`. From a workspace's object (`phoneSend.js`). */
  ALERT: "person.phones.alert",
});

/** The app's own client (`personRows.js` `CONSOLE_CLIENT_ID`, which imports this). Only it holds a phone. */
const CONSOLE_CLIENT_ID = "context_console";
export const MAX_PHONES = 10;
/** A phone the app has not opened on for this long gets no more alerts; opening the app saves it again. */
export const PHONE_KEPT_MS = 30 * 24 * 60 * 60 * 1000;
/** Far past the hour an app token lives, so nothing signed out can save again. */
export const ENDED_KEPT_MS = 2 * 24 * 60 * 60 * 1000;
/** Expo keeps its answer about an alert for a day, so the address it went to is kept no longer. */
export const RECEIPT_KEPT_MS = 24 * 60 * 60 * 1000;
/** How long an alert still opens its thread. */
export const ALERT_KEPT_MS = 30 * 24 * 60 * 60 * 1000;
const ADDRESS = /^Expo(?:nent)?PushToken\[[A-Za-z0-9_-]{8,128}\]$/;
/** In place of a sign-in once the account is deleted: every one of them is over. No sign-in's id can be this. */
const EVERYONE = "*";
const CODE = /^[0-9a-f]{64}$/;
const PLATFORMS = Object.freeze(["ios"]);
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const NOTE_ID = /^[A-Za-z0-9-]{1,128}$/;
const THREAD = /^[A-Za-z0-9_~:-]{1,200}$/;
export const ALERT_KINDS = Object.freeze(["ask", "mail", "mention", "reply"]);

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS phones (address TEXT PRIMARY KEY, platform TEXT NOT NULL, sign_in TEXT NOT NULL, ends INTEGER NOT NULL, at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS phones_ended (sign_in TEXT PRIMARY KEY, at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS phones_alerts (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, note_id TEXT NOT NULL, thread TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL, told_at INTEGER, count INTEGER NOT NULL DEFAULT 0, UNIQUE (workspace_id, note_id, thread))`,
  `CREATE TABLE IF NOT EXISTS phones_sent (ticket TEXT PRIMARY KEY, address TEXT NOT NULL, at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS phones_codes (code TEXT PRIMARY KEY)`,
  `CREATE INDEX IF NOT EXISTS phones_sent_at ON phones_sent (at)`,
  `CREATE INDEX IF NOT EXISTS phones_ended_at ON phones_ended (at)`,
  `CREATE INDEX IF NOT EXISTS phones_alerts_at ON phones_alerts (at)`,
];

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const refuse = (why) => {
  throw new AccessRowRefused(why);
};
const addressOf = (value) => (typeof value === "string" && ADDRESS.test(value) ? value : refuse("not a phone's alert address"));

/** The random id an alert carries: 128 bits, so it can't be guessed. */
const randomId = () => [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, "0")).join("");

/** @param {any} person the object's `personRows`, which holds the connections and the workspaces in reach. */
export function personPhones(sql, person) {
  for (const statement of SCHEMA) sql.exec(statement);

  /** The live sign-in behind the app's token, as `{id, ends}`, or null. */
  function signInOf(tokenHash, now) {
    if (person.home() !== ACCESS_HOMES.OBJECT) return null;
    const connection = person.connectionByToken(tokenHash);
    if (connection === null || connection.status !== "active" || !(connection.expiresAt > now)) return null;
    if (connection.clientId !== CONSOLE_CLIENT_ID || typeof connection.signIn !== "string" || !(connection.signInEnds > now)) return null;
    return all(sql.exec(`SELECT 1 FROM phones_ended WHERE sign_in IN (?, ?)`, connection.signIn, EVERYONE)).length > 0 ? null : { id: connection.signIn, ends: connection.signInEnds };
  }

  /** After any phone goes: what was kept of its address goes too. */
  const forgetGone = () => void sql.exec(`DELETE FROM phones_sent WHERE address NOT IN (SELECT address FROM phones)`); // full-scan-ok: a day of one person's alerts
  const drop = (address) => {
    sql.exec(`DELETE FROM phones WHERE address = ?`, address);
    forgetGone();
  };

  return {
    signedIn: (tokenHash, now = Date.now()) => signInOf(tokenHash, now) !== null,

    save({ tokenHash, address, platform }, now = Date.now()) {
      const held = addressOf(address);
      if (!PLATFORMS.includes(platform)) refuse("alerts are on iPhone only");
      const signIn = signInOf(tokenHash, now);
      if (signIn === null) return { saved: false };
      sql.exec(
        `INSERT INTO phones (address, platform, sign_in, ends, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(address) DO UPDATE SET platform = excluded.platform, sign_in = excluded.sign_in, ends = excluded.ends, at = excluded.at`,
        held, platform, signIn.id, signIn.ends, now,
      );
      sql.exec(`DELETE FROM phones WHERE address NOT IN (SELECT address FROM phones ORDER BY at DESC, address LIMIT ?)`, MAX_PHONES); // full-scan-ok: at most MAX_PHONES (10) rows
      forgetGone();
      return { saved: true };
    },

    /** Turned off on the phone itself. Any live sign-in of this person's may: only the phone knows its address. */
    remove({ tokenHash, address }, now = Date.now()) {
      const held = addressOf(address);
      if (signInOf(tokenHash, now) === null) return { removed: false };
      drop(held);
      return { removed: true };
    },

    state({ tokenHash, address }, now = Date.now()) {
      const held = addressOf(address);
      const signIn = signInOf(tokenHash, now);
      // Kept from an earlier sign-in here whose sign-out never reached us: it ended when this one began.
      if (signIn !== null) {
        sql.exec(`DELETE FROM phones WHERE address = ? AND sign_in <> ?`, held, signIn.id);
        forgetGone();
      }
      return { saved: signIn !== null && all(sql.exec(`SELECT 1 FROM phones WHERE address = ? AND sign_in = ? AND ends > ? AND at > ?`, held, signIn.id, now, now - PHONE_KEPT_MS)).length > 0 };
    },

    /** A sign-in ended, or with `all` the account did: its phones go. */
    signedOut({ signIn, all: everyone = false }, now = Date.now()) {
      const end = (which) => void sql.exec(`INSERT INTO phones_ended (sign_in, at) VALUES (?, ?) ON CONFLICT(sign_in) DO UPDATE SET at = excluded.at`, which, now);
      if (everyone === true) {
        end(EVERYONE);
        sql.exec(`DELETE FROM phones`);
        forgetGone();
        sql.exec(`DELETE FROM phones_alerts`);
        return { removed: true };
      }
      if (typeof signIn !== "string" || !ID.test(signIn)) refuse("a sign-out names its sign-in");
      sql.exec(`DELETE FROM phones_ended WHERE at < ?`, now - ENDED_KEPT_MS);
      end(signIn);
      sql.exec(`DELETE FROM phones WHERE sign_in = ?`, signIn); // full-scan-ok: at most MAX_PHONES (10) rows
      forgetGone();
      return { removed: true };
    },

    /** The one-way codes that may name this person. Listed before one does, and until it no longer can. */
    keepCode: (code) => (typeof code === "string" && CODE.test(code) ? void sql.exec(`INSERT INTO phones_codes (code) VALUES (?) ON CONFLICT(code) DO NOTHING`, code) : refuse("not a phone's code")),
    codes: () => all(sql.exec(`SELECT code FROM phones_codes`)).map((row) => row.code), // full-scan-ok: one row per phone this person has used
    forgetCode: (code) => void sql.exec(`DELETE FROM phones_codes WHERE code = ?`, code),

    /** Expo took an alert for a phone: the ticket Apple's answer comes under. Not kept for a phone that went meanwhile. */
    sent: (ticket, address, now = Date.now()) =>
      void sql.exec(`INSERT INTO phones_sent (ticket, address, at) SELECT ?, address, ? FROM phones WHERE address = ? ON CONFLICT(ticket) DO NOTHING`, ticket, now, address),

    /** Deletes every phone whose sign-in or 30 days are over, and every kept ticket past its day. */
    clear(now = Date.now()) {
      sql.exec(`DELETE FROM phones WHERE ends <= ? OR at <= ?`, now, now - PHONE_KEPT_MS); // full-scan-ok: at most MAX_PHONES (10) rows
      sql.exec(`DELETE FROM phones_sent WHERE at <= ?`, now - RECEIPT_KEPT_MS);
      forgetGone();
    },
    /** When `clear` next has something to delete, or null. */
    clearAt() {
      const phone = all(sql.exec(`SELECT MIN(MIN(ends, at + ?)) AS at FROM phones`, PHONE_KEPT_MS))[0]?.at ?? null; // full-scan-ok: at most MAX_PHONES (10) rows
      const oldest = all(sql.exec(`SELECT MIN(at) AS at FROM phones_sent`))[0]?.at ?? null;
      const times = [phone, oldest === null ? null : oldest + RECEIPT_KEPT_MS].filter((at) => at !== null);
      return times.length === 0 ? null : Math.min(...times);
    },

    /** The addresses an alert goes to now. */
    addresses: (now = Date.now()) => all(sql.exec(`SELECT address FROM phones WHERE ends > ? AND at > ? ORDER BY at DESC`, now, now - PHONE_KEPT_MS)).map((row) => row.address), // full-scan-ok: at most MAX_PHONES (10) rows
    /** An address Apple says is dead, or that another person's sign-in has taken. */
    drop,

    /**
     * The one id for a thread's alerts, so a newer one replaces the last. Until the thread is read, the next is `quiet`
     * and adds to the `unopened` messages the last one spoke for.
     */
    alertFor({ workspaceId, noteId, thread, kind, seenAt = 0 }, now = Date.now()) {
      if (typeof workspaceId !== "string" || !ID.test(workspaceId)) refuse("an alert names its workspace");
      if (typeof noteId !== "string" || !NOTE_ID.test(noteId) || typeof thread !== "string" || !THREAD.test(thread)) refuse("an alert names its thread");
      if (!ALERT_KINDS.includes(kind)) refuse("not a kind of alert");
      sql.exec(`DELETE FROM phones_alerts WHERE at < ?`, now - ALERT_KEPT_MS);
      const held = all(sql.exec(`SELECT id, told_at, count FROM phones_alerts WHERE workspace_id = ? AND note_id = ? AND thread = ?`, workspaceId, noteId, thread))[0];
      if (held === undefined) return { id: randomId(), quiet: false, unopened: 0 };
      const quiet = held.told_at !== null && !(Number(seenAt) >= Number(held.told_at));
      return { id: held.id, quiet, unopened: quiet ? Number(held.count) : 0 };
    },
    /** It went out: what its next update builds on. */
    alerted: (id, count, now = Date.now()) => void sql.exec(`UPDATE phones_alerts SET told_at = ?, count = ? WHERE id = ?`, now, count, id),
    /** Kept before it is sent, so a tap on it always finds its thread. */
    keepAlert(id, { workspaceId, noteId, thread, kind }, now = Date.now()) {
      sql.exec(
        `INSERT INTO phones_alerts (id, workspace_id, note_id, thread, kind, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, at = excluded.at`,
        id, workspaceId, noteId, thread, kind, now,
      );
    },

    /**
     * Where a tapped alert goes, for the person signed in now. Null is one answer for all of these: another person's
     * alert, one too old, and a workspace they have left. Whether they may open the note is asked where it is read.
     */
    open({ tokenHash, alert }, now = Date.now()) {
      if (typeof alert !== "string" || !/^[0-9a-f]{32}$/.test(alert) || signInOf(tokenHash, now) === null) return { opens: null };
      const row = all(sql.exec(`SELECT workspace_id, note_id, thread, kind, at FROM phones_alerts WHERE id = ? AND at > ?`, alert, now - ALERT_KEPT_MS))[0];
      const reach = row === undefined ? undefined : person.live("reach").find((each) => each.workspaceId === row.workspace_id && !each.pinned);
      if (reach === undefined) return { opens: null };
      return { opens: { workspaceId: row.workspace_id, slug: reach.slug, noteId: row.note_id, thread: row.thread, kind: row.kind } };
    },
  };
}
