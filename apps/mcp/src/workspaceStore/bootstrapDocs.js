import { BOT_INBOX_KEPT_MS } from "./botInbox.js";

// Outside both row IDs and path: fallback keys. Keep the wake independent of
// any one assignment so closing it cannot suppress the rest of the backlog.
export const BOOTSTRAP_KEY = "runner:unified-docs-v1";

// Read does not mean done. Only current assignments on live files qualify.
// A waiting_on assignment goes solely to the person who can unblock the owner.
// Lifecycle steps survive ordinary inbox pruning. Recheck before every retry.
const eligible = `
  SELECT DISTINCT q.bot FROM ws_bot_asks q
  JOIN ws_rows r ON r.note_id = q.note_id AND r.kind = 'file' AND r.gone = 0
  WHERE q.kind = 'doc' AND (
    EXISTS (
      SELECT 1 FROM ws_lifecycle_asks l
      JOIN ws_lifecycle_files f ON f.note_id = l.note_id AND f.etag IS r.etag
      WHERE l.note_id = q.note_id AND l.bot = q.bot
        AND 'lifecycle:' || l.step = q.thread_key
        AND (l.state = 'active' OR l.roles = 'waiting')
    ) OR (q.at >= ? AND EXISTS (
      SELECT 1 FROM ws_doc_asks d
      WHERE d.note_id = q.note_id AND d.bot = q.bot AND d.key = q.thread_key
    ))
  )`;

export function stillOwed(sql, bot, at) {
  return sql.exec(eligible + " AND q.bot = ? LIMIT 1", at - BOT_INBOX_KEPT_MS, bot).toArray().length > 0;
}

/** The first successful open after enabling the unified inbox adds one normal batched
 * signal per eligible managed bot. The workspace marker and wakes commit together.
 * The existing runner gate still enforces pauses, budget and the bound bot's access.
 */
export function bootstrapDocs({ sql, transact, areaRoutines }, at = Date.now()) {
  if (sql.exec("SELECT 1 FROM ws_area_meta WHERE k = ?", BOOTSTRAP_KEY).toArray().length) return 0;
  return transact(() => {
    let queued = 0;
    for (const { bot } of sql.exec(eligible, at - BOT_INBOX_KEPT_MS).toArray()) {
      if (areaRoutines.inbox.states.queueDoc({ bot, note_key: BOOTSTRAP_KEY, thread_key: "" })) queued++;
    }
    sql.exec("INSERT INTO ws_area_meta (k, v) VALUES (?, ?)", BOOTSTRAP_KEY, String(at));
    return queued;
  });
}
