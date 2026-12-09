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

/** How long one sweep may take before the check-in goes on without the rest. */
export const SWEEP_BUDGET_MS = 3000;

/**
 * @param {any} store the session's store, with `objectBots` (`store/objectBots.js`)
 * @returns {Promise<number>} sheets handed over
 */
export async function sweepLifecycles(store, { now = Date.now, budgetMs = SWEEP_BUDGET_MS } = {}) {
  const bots = store?.objectBots;
  if (typeof bots?.lifecycleStale !== "function" || typeof bots.lifecycleSaved !== "function" || typeof store.get !== "function") return 0;
  const started = now();
  let handed = 0;
  try {
    for (const path of await bots.lifecycleStale()) {
      if (now() - started > budgetMs) break;
      const found = await store.get(path).catch(() => null);
      if (found === null || typeof found?.text !== "function") continue;
      const text = await found.text();
      if (typeof text !== "string") continue;
      // A sealed sheet's steps are not read here: handed over empty, it is read as open on nothing, and not again.
      if ((await bots.lifecycleSaved(path, isEncryptedNote(text) ? "" : text)) !== null) handed += 1;
    }
  } catch {
    // A sweep never fails a check-in.
  }
  return handed;
}
