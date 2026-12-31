import { indexedSheet } from "../apps/notes.js";
import { isEncryptedNote } from "../encryption/format.js";

/**
 * One line per List open the index took part in: which way answered and the index's health, with its running parity
 * counts, so the rollout bar (zero differences over at least 100 staff loads, SUPA-310) can be read from the logs.
 * Counts and the workspace's id only, never a path.
 */
export function indexSaid(store, index, log = console.log) {
  if (index === null || typeof index !== "object") return;
  const count = (value) => (Number.isFinite(value) ? value : null);
  const pair = (value) => ({ same: count(value?.same), differ: count(value?.differ) });
  try {
    log(
      JSON.stringify({
        event: "project_index_list",
        ...(typeof store?.actor?.workspaceId === "string" ? { workspace: store.actor.workspaceId } : {}),
        answered: typeof index.answered === "string" ? index.answered : null,
        ready: index.ready === true,
        dirty: count(index.dirty),
        uncertain: count(index.uncertain),
        parity: pair(index.parity),
        lifecycleParity: pair(index.lifecycleParity),
        ...(index.lifecycles ? { lifecycles: { told: count(index.lifecycles.told), untold: count(index.lifecycles.untold) } } : {}),
      }),
    );
  } catch {
    // Saying it never fails the List.
  }
}

/**
 * The shadow lifecycle check: each sheet read as stored and compared, as the List draws it, with what the index would have served.
 * Counted in the object; never fails or changes the List.
 */
export async function checkLifecycles(store, client, judged, checks) {
  if (checks.length === 0 || typeof store?.get !== "function") return;
  try {
    const results = await Promise.all(
      checks.map(async ({ path, etag, text: kept, sealed }) => {
        const found = await store.get(path).catch(() => null);
        if (found === null || typeof found?.text !== "function" || found.etag !== etag) return null;
        if (found.size > 512 * 1024) return null;
        const text = await found.text().catch(() => null);
        if (typeof text !== "string" || text.length > 512 * 1024) return null;
        if (isEncryptedNote(text) || sealed === true) return { path, same: isEncryptedNote(text) && sealed === true };
        const indexed = indexedSheet(text);
        return indexed === null ? null : { path, same: indexed.includes(kept) };
      }),
    );
    const compared = results.filter((result) => result !== null);
    if (compared.length === 0) return;
    const differ = compared.filter((result) => !result.same).map((result) => result.path);
    await client.facts({ ask: "projectIndexParity", surface: "app", same: differ.length === 0, paths: differ, ...judged });
  } catch {
    // A check never fails the List.
  }
}
