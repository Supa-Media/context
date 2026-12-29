/**
 * Whoever changed who can open a note is told where the original of a page it was made from did not follow
 * (`workspaceStore/pageCopies.js`; `docs/decisions/app-and-console/pages.md`, "The original stays no wider than its
 * note"). The workspace's object tries again on every later change, and says it here again until it has.
 *
 * Names go to an owner alone: anybody else hears that there is one, and who can close it.
 */

/** The tools that may take a note from somebody. */
const TAKES_AWAY = new Set(["set_visibility", "set_folder_visibility", "set_encryption", "archive_note", "move_note", "move_notes", "move_folder", "move_folders"]);
const SHOWN = 5;

/** The originals still open to people who lost their note, asked of the object: `{open, paths, closed}`, or null where there is none to ask. Throws when the object refuses or fails the question. */
export async function originalsOf(store, note) {
  const reading = store?.objectReading;
  if (reading?.home !== "object" || typeof reading.client?.write?.originals !== "function") return null;
  const answer = await reading.client.write.originals(note === undefined ? {} : { note });
  if (answer?.ok !== true) throw new Error("the object could not say which originals are open");
  return { open: answer.originals ?? 0, paths: answer.paths ?? [], closed: answer.closed ?? [] };
}

/** What to say of `{open, paths}`, or null for nothing. */
export function originalsLine({ open, paths }, owner) {
  if (open === 0) return null;
  const one = open === 1;
  const what = one ? "The original of a page that became a note" : `The originals of ${open} pages that became notes`;
  const lead = `${what} could not be made private with ${one ? "it" : "them"}, so people who can no longer open the ${one ? "note" : "notes"} may still open ${one ? "that copy" : "those copies"}.`;
  if (!owner) return `${lead} An owner of this workspace can make ${one ? "it" : "them"} private, under pages in the archive.`;
  const rest = open - Math.min(paths.length, SHOWN);
  return `${lead} It is tried again at the next change; to close ${one ? "it" : "them"} now, make ${one ? "it" : "them"} private: ${paths.slice(0, SHOWN).join(", ")}${rest > 0 ? ` and ${rest} more` : ""}.`;
}

/** `result` of the tool `name`, with that line after it where there is one to say. */
export async function withOriginalsTold(name, result, store) {
  if (!TAKES_AWAY.has(name) || result?.isError === true || !Array.isArray(result?.content)) return result;
  // No further trip where the object made the change itself and left nothing open.
  if (store?.objectReading?.client?.originalsDue?.() !== true) return result;
  let line;
  try {
    const said = await originalsOf(store);
    line = said === null ? null : originalsLine(said, store.actor?.role === "owner" && store.actor.groupChat !== true);
  } catch {
    // Not known is not "all closed": the change itself landed, and the object still holds what is open.
    line = "Whether the originals of pages that became notes are closed too could not be checked just now.";
  }
  return line === null ? result : { ...result, content: [...result.content, { type: "text", text: line }] };
}

/** The app's line for an original that stayed open after a change: what happened and what to do (`docs/design/ui-guide/8-copy.md`). */
function openInApp({ open, paths }, owner) {
  if (open === 0) return null;
  const one = open === 1;
  const lead = one ? "An original page couldn't be made private with its note." : `${open} original pages couldn't be made private with their notes.`;
  if (!owner) return `${lead} Ask an owner to make ${one ? "it" : "them"} private.`;
  return one && paths.length > 0 ? `${lead} Make it private: ${paths[0]}` : `${lead} Make ${one ? "it" : "them"} private in the archive, under pages.`;
}

/** The app's line after a restore, for a note whose original stays closed to people the note is open to. */
function closedInApp({ closed }, owner) {
  if (closed.length === 0) return null;
  return owner ? `The original page is still private. To share it, open ${closed[0]}` : "The original page is still private. An owner can share it.";
}

/**
 * The same for the app (`live/fileOpsRoute.js`, `live/noteVisibilityRoute.js`), as `{said}` for its answer, or nothing:
 * the originals left open by a change just made, or, for `restored`, the note at that path brought back.
 */
export async function originalsSaid(store, session, restored) {
  const client = store?.objectReading?.client;
  const owner = session?.role === "owner";
  const due = client?.originalsDue?.() === true;
  if (!due && restored === undefined) return {};
  try {
    const told = await originalsOf(store, restored);
    if (told === null) return {};
    const lines = [due ? openInApp(told, owner) : null, restored === undefined ? null : closedInApp(told, owner)].filter((line) => line !== null);
    return lines.length === 0 ? {} : { said: lines.join(" ") };
  } catch {
    // The change itself landed; say the check failed rather than taking a failure for "nothing open".
    const line = due
      ? "Whether the originals of pages that became notes are closed too could not be checked just now."
      : "Whether the original page is still private could not be checked just now.";
    return { said: line };
  }
}
