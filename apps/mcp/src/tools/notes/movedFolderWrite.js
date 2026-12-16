/**
 * A write to a folder that has moved lands where the folder went (Dev2, 2026-12-16: moving `areas/` under
 * `organization/`).
 *
 * Reads already follow a move (`read.js` over `forwarding.js`). Writes did not: an agent that wrote a path down
 * (`areas/finance/spend-approvals.md` in its rules) and saves to it after the folder moved would start a second
 * `areas/` at the top level, beside the one that moved, and the next read of that path would find the new stray note
 * instead of the real one. Every note links and every reader would then disagree about which is the folder.
 *
 * So a save that would create a note whose top-level folder no longer exists, under a folder the forwarding ledger
 * says moved, is saved at the folder's new place instead, and the answer says so (`write.js`, after its find). A save
 * to a note that exists costs nothing more. Narrow on purpose:
 *
 * - Only when the path's first segment is not a live top-level folder now. While the old folder exists, a path means
 *   what it says, as it does for reads.
 * - Only folder moves. A single note's old path is not followed for a write: the note may have been archived, and a
 *   save there should not reach into the archive.
 * - The destination is judged by the same privacy rules as any write afterwards; nothing here widens anything.
 */
import { forwardPath, readForwarding } from "../../forwarding.js";

/** The path a write to `path` should land at, or null to write `path` as given. Never throws. */
export async function movedFolderWritePath(store, path) {
  if (typeof path !== "string" || !path.includes("/")) return null;
  const top = path.slice(0, path.indexOf("/"));
  if (top === "" || top.startsWith(".")) return null;
  try {
    // The ledger first: most saves are under no moved folder, and then nothing else is asked.
    const ledger = await readForwarding(store);
    const folders = { ...ledger, entries: (ledger.entries ?? []).filter((entry) => entry.kind === "folder") };
    const moved = forwardPath(folders, path);
    if (typeof moved !== "string" || moved === path || moved.startsWith(".")) return null;
    // Only once the old top-level folder is gone: while it is there, the path means what it says.
    if (typeof store?.treeFacts !== "function") return null;
    const jobs = await store.treeFacts({ ask: "jobs" });
    if (jobs?.served !== true || !Array.isArray(jobs.roots) || jobs.roots.includes(top)) return null;
    return moved;
  } catch {
    return null;
  }
}

/** The note added to a save's answer when it followed its folder. */
export function movedFolderLine(from, to) {
  return `note: ${from.slice(0, from.indexOf("/"))}/ has moved, so this was saved at ${to}. Use that path from now on.`;
}

/** `result` with `line` put first in its text, unless it is an error. */
export function withMovedFolderLine(result, from, to) {
  if (!result || result.isError === true || !Array.isArray(result.content)) return result;
  return { ...result, content: [{ type: "text", text: movedFolderLine(from, to) }, ...result.content] };
}

/**
 * For `write.js` after its find of a note that does not exist: the answer of saving it where its moved folder went
 * (`save(to, {followedFolder: true})`), or null to save it as asked. Followed once, never twice.
 */
export async function followMovedFolder(store, path, options, save) {
  if (options?.followedFolder === true) return null;
  const moved = await movedFolderWritePath(store, path);
  if (moved === null) return null;
  return withMovedFolderLine(await save(moved, { followedFolder: true }), path, moved);
}
