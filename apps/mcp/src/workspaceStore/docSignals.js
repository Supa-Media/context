import { BOOTSTRAP_KEY, stillOwed } from "./bootstrapDocs.js";

/**
 * Lifecycle and document changes need a managed-runner wake too. Reuse the workspace's
 * durable retry alarm. Only the opaque version and bot leave the workspace. The runner
 * must use the permission-filtered check-in to discover the work. A successful signal
 * never marks an ask seen, accepted or complete.
 */
export function docSignals(sql, { managed, signal, waiting = () => [], backoff, now }) {
  return {
    queue(row) {
      if (!managed(row.bot)) return false;
      const message = JSON.stringify({ type: "wake", bot: row.bot, version: crypto.randomUUID() });
      sql.exec(
        "INSERT INTO ws_ask_retry (bot, note_key, thread_key, message, attempts, next_at) VALUES (?, ?, ?, ?, 0, ?) " +
          "ON CONFLICT(bot, note_key, thread_key) DO UPDATE SET message = excluded.message, attempts = 0, next_at = excluded.next_at",
        row.bot,
        row.note_key,
        row.thread_key,
        message,
        now(),
      );
      return true;
    },
    send(row, message, at) {
      const key = [row.bot, row.note_key, row.thread_key];
      // Scope every write to this version. An old response cannot consume a newer wake.
      const remove = () =>
        sql.exec("DELETE FROM ws_ask_retry WHERE bot = ? AND note_key = ? AND thread_key = ? AND message = ?", ...key, row.message);
      const item = row.note_key === BOOTSTRAP_KEY ? stillOwed(sql, waiting, row.bot, at) : sql
        .exec(
          "SELECT 1 FROM ws_bot_asks WHERE bot = ? AND note_key = ? AND thread_key = ? AND kind = 'doc' AND (read_at IS NULL OR read_at < at)",
          ...key,
        )
        .toArray()[0];
      if (!item || !managed(row.bot)) {
        remove();
        return;
      }
      if (row.attempts > backoff.length) {
        // The assignment stays visible in Context. Keep names, paths and transport errors out of logs.
        console.log(JSON.stringify({ event: "doc_wake_exhausted", attempts: row.attempts }));
        remove();
        return;
      }
      // Persist the next attempt before doing I/O so an eviction cannot lose this wake.
      const delay = backoff[Math.min(row.attempts, backoff.length - 1)];
      sql.exec(
        "UPDATE ws_ask_retry SET attempts = attempts + 1, next_at = ? WHERE bot = ? AND note_key = ? AND thread_key = ? AND message = ?",
        at + delay,
        ...key,
        row.message,
      );
      try {
        Promise.resolve(signal(message))
          .then((answer) => {
            if (answer?.ok === true) remove();
          })
          .catch(() => {});
      } catch {
        // The alarm owns retries.
      }
    },
  };
}
