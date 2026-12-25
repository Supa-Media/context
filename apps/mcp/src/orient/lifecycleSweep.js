/**
 * A check-in's lifecycle sweep (`workspaceStore/lifecycleAsks.js`). The workspace object keeps lifecycle steps in the
 * bots' inboxes, but a sheet's bytes live in the files bucket, which it cannot read: every sheet save hands its text
 * over (`ws.form.saved`), and this hands over the rest. Before a bot's check-in reads its queue, the object names the
 * lifecycle sheets this connection may open whose newest save it has not read (never read, as at launch, or a
 * hand-over that was lost), a few at a time; each is read here and handed over, so the check-in that follows lists
 * their steps. Nothing is kept here. It never fails or holds up the check-in: a sheet it cannot read is left for the
 * next one.
 */

import { isEncryptedNote } from "../encryption.js";
import { phase } from "../mcp/phase.js";

/** How long one sweep may take before the check-in goes on without the rest. */
export const SWEEP_BUDGET_MS = 3000;

/**
 * With flag `mcp.check-sweep-behind` (on by default, `store.sweepBehind`): how long a check-in waits for its sweep. The
 * reads still on their way then finish behind the response (`store.defer`), so their hand-overs land for the next
 * check-in instead of holding this one. Production, run 51387082716 (2026-12-23): the sweep's one lookup took p50
 * 6.2 s in 21% of orient calls, so each of those check-ins waited the whole 3 s budget.
 */
export const SWEEP_HOLD_MS = 300;
export const CHECK_SWEEP_BEHIND_FLAG = "mcp.check-sweep-behind";

/**
 * A sheet's text as stored, with the etag it was read at (the project index keeps its steps only at that version,
 * `workspaceStore/projectSheets.js`), or `null` where it cannot be read now (it is left for the next sweep).
 */
async function sheetText(store, path) {
  // Timed as `phase:sweep_sheet_read`, so a trace names this read apart from the other `ws.collab.read` callers (SUPA-322).
  const found = await phase(store, "sweep_sheet_read", () => store.get(path)).catch(() => null);
  if (found === null || typeof found?.text !== "function") return null;
  const text = await found.text().catch(() => null);
  return typeof text === "string" ? { text, etag: typeof found.etag === "string" ? found.etag : null } : null;
}

/** Hand one sheet's text over; 1 when the object took it. A sealed sheet's steps are not read here: handed over empty. */
async function handOver(bots, path, { text, etag }) {
  const sealed = isEncryptedNote(text);
  return (await bots.lifecycleSaved(path, sealed ? "" : text, { etag, sealed })) !== null ? 1 : 0;
}

/**
 * Every stale sheet at once (flag `mcp.orient-batched-reads`): one lookup names all their rows (the id layer's
 * `oneRead` view and its `prime`), their bytes are read side by side, and each is handed over as it arrives. One at a
 * time this was a lookup, a read and a hand-over per sheet, up to ten in a row on every check-in.
 */
async function sweepTogether(store, bots, paths, budgetMs, behind = null) {
  const view = store.oneRead(store);
  let handed = 0;
  let timer;
  const work = (async () => {
    await view.prime(paths).catch(() => {});
    await Promise.all(paths.map(async (path) => {
      const text = await sheetText(view, path);
      // Awaited first: `handed += await ...` reads `handed` before the wait, so parallel hand-overs lost each other's count.
      const one = text === null ? 0 : await handOver(bots, path, text).catch(() => 0);
      handed += one;
    }));
  })();
  // The check-in goes on without whatever is still on its way when the budget is spent; the next sweep reads it.
  const spent = new Promise((resolve) => { timer = setTimeout(resolve, budgetMs); });
  let done = false;
  const finished = work.then(() => { done = true; }, () => { done = true; });
  try {
    await Promise.race([finished, spent]);
  } finally {
    clearTimeout(timer);
  }
  // Still reading: kept alive behind the response, so its hand-overs land for the next check-in.
  if (!done && behind !== null) behind(finished);
  return handed;
}

/**
 * @param {any} store the session's store, with `objectBots` (`store/objectBots.js`)
 * @param {{now?: () => number, budgetMs?: number, holdMs?: number, stale?: string[]|null}} [options] `stale`: the sheets,
 *   where the object has just named them (`workspaceStore/serveBotCheckIn.js`)
 * @returns {Promise<number>} sheets handed over
 */
export async function sweepLifecycles(store, { now = Date.now, budgetMs = SWEEP_BUDGET_MS, holdMs = SWEEP_HOLD_MS, stale = null } = {}) {
  const bots = store?.objectBots;
  if (typeof bots?.lifecycleStale !== "function" || typeof bots.lifecycleSaved !== "function" || typeof store.get !== "function") return 0;
  const started = now();
  let handed = 0;
  try {
    const paths = stale ?? await bots.lifecycleStale();
    if (paths.length === 0) return 0;
    if (store.orientBatchedReads === true && typeof store.oneRead === "function") {
      // Only where the rest can go on behind the response: without `defer`, a shorter hold would only drop more of it.
      const behind = store.sweepBehind === true && typeof store.defer === "function" ? (rest) => store.defer(rest) : null;
      return await sweepTogether(store, bots, paths, behind !== null ? Math.min(holdMs, budgetMs) : budgetMs, behind);
    }
    for (const path of paths) {
      if (now() - started > budgetMs) break;
      const text = await sheetText(store, path);
      if (text === null) continue;
      handed += await handOver(bots, path, text);
    }
  } catch {
    // A sweep never fails a check-in.
  }
  return handed;
}
