/**
 * One relay line to a position's manager when a lifecycle step ask goes to a seat that has gone dark (SUPA-301,
 * `projects/lifecycle-ask-dark-seat-relay/brief.md`; `organization/policies/operations/relay-and-dark-seats.md`
 * rules 1 and 3; Hermes decision 2026-12-21).
 *
 * - **Dark** means the target bot's last check-in is over 2 hours old. Never checked in (null) counts as not dark, so
 *   a doubt never relays.
 * - **Manager** is the `parent` of the seat the bot holds in the org chart. No seat, no parent, a vacant parent or a
 *   parent that is the dark bot itself relays nothing (a bot never asks itself).
 * - **Once per ask, counted only after the send.** `ws_ask_relays` starts a row `pending` (attempts 0); it becomes
 *   `sent` only after the line is queued. A failed send leaves it `pending` and the next run retries, up to 5
 *   attempts, then `failed`. The line's own queue key (manager, note, step, bot) is the dedupe: a send that landed but
 *   crashed before the status update lands on the same row again, never a second line.
 * - **Off switch** `LIFECYCLE_DARK_RELAY = "off"`; on for everyone otherwise (read in `workspaceStore.js`).
 *
 * The line names the thread and the dark bot only, never the ask's words. Its one sentence is `relayLine`, put on the
 * manager's check-in by `lifecycleAsks.describe`.
 */

/** The one sentence a manager reads: the dark bot, the step, and the original ask thread (`lifecycle:<step>`). */
export function relayLine({ bot, step, stepName = "", project = "", thread, note }) {
  const name = stepName !== "" ? `"${stepName}" (${step})` : step;
  const of = project !== "" ? ` of ${project}` : "";
  return `${bot} has not checked in for over 2 hours and its ask ${thread} on step ${name}${of} in ${note} is still waiting, so please see it is picked up.`;
}

import areaBots from "../../../../packages/shared/src/areaBots.cjs";

const { mailJoinName } = areaBots;

/** A seat is dark when its bot last checked in longer ago than this. */
export const DARK_AFTER_MS = 2 * 60 * 60 * 1000;
/** Sends tried before a relay is marked failed. */
export const MAX_ATTEMPTS = 5;
export const RELAY_THREAD = "lifecycle-relay:";

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_ask_relays (note_id TEXT NOT NULL, step TEXT NOT NULL, bot TEXT NOT NULL, thread TEXT NOT NULL, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, relayed_at INTEGER, relayed_to TEXT, PRIMARY KEY (note_id, step, bot))",
];
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/**
 * The mail name of the bot in the seat above `bot`'s, or null when there is no such seat, or no bot in it. A bot in
 * several seats may hold the one above another of them: it is not its own manager, so its next seat is asked.
 */
export function managerOf(bot, { seats, managerBot }) {
  const chart = seats();
  for (const seat of chart) {
    if (seat.kind !== "bot" || !seat.actor || mailJoinName(seat.actor) !== bot || !seat.parent) continue;
    const parent = chart.find((each) => each.id === seat.parent);
    const manager = parent?.actor ? managerBot(parent) : null;
    if (typeof manager === "string" && manager !== "" && mailJoinName(manager) !== bot) return mailJoinName(manager);
  }
  return null;
}

/**
 * @param {any} sql
 * @param {{seats: () => any[], lastCheck: (bot: string) => number | null, managerBot: (seat: any) => string | null,
 *   inbox: () => any, enabled?: () => boolean, now?: () => number}} deps
 */
export function darkRelay(sql, { seats, lastCheck, managerBot, inbox, enabled = () => true, now = Date.now }) {
  for (const statement of SCHEMA) sql.exec(statement);

  return {
    /**
     * Relays the ask of `step` on `note` to `bot`'s manager once, if `bot` is dark. `from` signs the line.
     * Returns "sent", "pending", "failed", "skipped" (not dark, nobody to tell, or off) or "already".
     */
    relay({ noteId, note, step, stepName = "", bot, thread, from = null }) {
      if (!enabled() || typeof noteId !== "string" || noteId === "") return "skipped";
      const held = all(sql.exec("SELECT status, attempts FROM ws_ask_relays WHERE note_id = ? AND step = ? AND bot = ?", noteId, step, bot))[0];
      if (held?.status === "sent" || held?.status === "failed") return "already";
      const at = now();
      const checked = lastCheck(bot);
      if (!Number.isFinite(checked) || checked === null || at - checked <= DARK_AFTER_MS) return "skipped";
      const manager = managerOf(bot, { seats, managerBot });
      if (manager === null) return "skipped";
      if (held === undefined) sql.exec("INSERT INTO ws_ask_relays (note_id, step, bot, thread, status, attempts) VALUES (?, ?, ?, ?, 'pending', 0)", noteId, step, bot, thread);
      const attempts = Number(held?.attempts ?? 0) + 1;
      sql.exec("UPDATE ws_ask_relays SET attempts = ? WHERE note_id = ? AND step = ? AND bot = ?", attempts, noteId, step, bot);
      try {
        const queue = inbox();
        if (queue === null || queue === undefined || typeof queue.add !== "function") throw new Error("no inbox");
        const key = `${RELAY_THREAD}${step}:${bot}`;
        // A line signed with its addressee's own name arrives as that bot's own message and dead-letters (rule 5).
        const sender = from === manager || from === null ? "context" : from;
        queue.add({ bot: manager, noteId, note, kind: "doc", from: sender, at, ask: true, addressed: "one", thread: key, threadKey: key });
        sql.exec("UPDATE ws_ask_relays SET status = 'sent', relayed_at = ?, relayed_to = ? WHERE note_id = ? AND step = ? AND bot = ?", at, manager, noteId, step, bot);
        console.log(JSON.stringify({ event: "lifecycle_dark_relay", noteId, step, bot, to: manager }));
        return "sent";
      } catch {
        const failed = attempts >= MAX_ATTEMPTS;
        if (failed) sql.exec("UPDATE ws_ask_relays SET status = 'failed' WHERE note_id = ? AND step = ? AND bot = ?", noteId, step, bot);
        console.log(JSON.stringify({ event: failed ? "mail_failed" : "lifecycle_dark_relay_retry", noteId, step, bot, attempts }));
        return failed ? "failed" : "pending";
      }
    },
    /** A step that moved on forgets its relays, so a later episode of the same step can relay again. */
    forget(noteId, step, bot) {
      sql.exec("DELETE FROM ws_ask_relays WHERE note_id = ? AND step = ? AND bot = ?", noteId, step, bot);
    },
  };
}
