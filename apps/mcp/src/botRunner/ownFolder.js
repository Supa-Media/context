/**
 * Whether a bot's run may read its own private folder (`docs/decisions/privacy-and-sharing/bots-own-folder.md`),
 * decided once, as the run starts: only a run started from the folder's own card, and only while that card is private,
 * so nobody but its person can have written what the run is told to do. The answer is kept in the workspace's object
 * by the run's access token, hashed (`workspaceStore/runFolders.js`), where the agents' door asks for it.
 */
import { sha256Hex } from "../controlPlane/client.js";
import { effectiveVisibility, ownFoldersOf } from "../privacy/engine.js";
import { loadPrivacyState } from "../privacy/state.js";

const fold = (path) => String(path).toLowerCase();

/**
 * `{holds: true}` (recorded), `{holds: false}` (the run reads as any other), or `{refused}`: `other_card` where the
 * card found is not the private one in the folder, `own_unread` where that could not be told. `store` and `session`
 * are the start's own, opened holding the folder.
 */
export async function ownFolderOfRun({ store, session, card, until }) {
  const folders = ownFoldersOf(session.grantedGroups);
  if (folders.length === 0) return { holds: false };
  const { rules, overrides, error } = await loadPrivacyState(store).catch(() => ({ error: true }));
  if (error) return { refused: "own_unread" };
  const isPrivate = (path) => effectiveVisibility(path, rules, overrides) === "private";
  const own = folders.find((folder) => fold(card.path) === `${folder}/about.md`);
  if (own === undefined) {
    for (const folder of folders) {
      const path = `${folder}/about.md`;
      const there = await Promise.resolve().then(() => store.head(path)).then((found) => found !== null && found !== undefined, () => null);
      if (there === null) return { refused: "own_unread" };
      if (there && isPrivate(path)) return { refused: "other_card" };
    }
    return { holds: false };
  }
  if (!isPrivate(card.path)) return { holds: false };
  const kept = await Promise.resolve()
    .then(async () => store.objectReading.client.runFolder.keep({ run: await sha256Hex(session.accessToken), folder: own, until }))
    .catch(() => null);
  return kept?.ok === true ? { holds: true } : { refused: "own_unread" };
}

/**
 * Whether a run of `bot`'s may have read its private folder lately, so its shared transcript leaves out what its tools
 * answered. Asked by the bot's mail name, which the grant holds, and never by where its card is found: that can change
 * while it runs. Unread is "yes". False for every bot that never held one.
 */
export async function mayHaveReadOwnFolder({ store, session, bot }) {
  if (ownFoldersOf(session.grantedGroups).length > 0) return true;
  const client = store?.objectReading?.client;
  if (session.workspaceKind !== "personal" || typeof client?.runFolder?.recent !== "function") return false;
  return await client.runFolder.recent({ bot }).then((answer) => answer?.recent !== false, () => true);
}
