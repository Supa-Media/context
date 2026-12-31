import { BOT_INBOX_KEPT_MS } from "./botInbox.js";

// Outside both row IDs and path: fallback keys. Keep the wake independent of
// any one assignment so closing it cannot suppress the rest of the backlog.
export const BOOTSTRAP_KEY = "runner:unified-docs-v1";

// Read does not mean done. Only current assignments on live files qualify: lines in documents, and what the apps here say
// waits on a bot now (`apps/objectApps.js` `waiting`). Recheck before every retry.
// full-scan-ok: the bots' queues, once in a workspace's life; every later ask names one bot
const eligible = `
  SELECT DISTINCT q.bot FROM ws_bot_asks q
  JOIN ws_rows r ON r.note_id = q.note_id AND r.kind = 'file' AND r.gone = 0
  WHERE q.kind = 'doc' AND q.at >= ? AND EXISTS (
    SELECT 1 FROM ws_doc_asks d
    WHERE d.note_id = q.note_id AND d.bot = q.bot AND d.key = q.thread_key
  )`;

/** @param {(bot?: string) => string[]} waiting the apps' own answer */
export function stillOwed(sql, waiting, bot, at) {
  return waiting(bot).length > 0 || sql.exec(eligible + " AND q.bot = ? LIMIT 1", at - BOT_INBOX_KEPT_MS, bot).toArray().length > 0;
}

/** The first successful open after enabling the unified inbox adds one normal batched
 * signal per eligible managed bot. The workspace marker and wakes commit together.
 * The existing runner gate still enforces pauses, budget and the bound bot's access.
 */
export function bootstrapDocs({ sql, transact, areaRoutines, apps }, at = Date.now()) {
  if (sql.exec("SELECT 1 FROM ws_area_meta WHERE k = ?", BOOTSTRAP_KEY).toArray().length) return 0;
  return transact(() => {
    let queued = 0;
    const lines = sql.exec(eligible, at - BOT_INBOX_KEPT_MS).toArray().map(({ bot }) => bot);
    for (const bot of new Set([...(apps?.waiting() ?? []), ...lines])) {
      if (areaRoutines.inbox.states.queueDoc({ bot, note_key: BOOTSTRAP_KEY, thread_key: "" })) queued++;
    }
    sql.exec("INSERT INTO ws_area_meta (k, v) VALUES (?, ?)", BOOTSTRAP_KEY, String(at));
    return queued;
  });
}
