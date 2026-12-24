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

/** The originals still open to people who lost their note, asked of the object: `{open, paths, closed}`, or null where there is none to ask. */
export async function originalsOf(store, note) {
  const reading = store?.objectReading;
  if (reading?.home !== "object" || typeof reading.client?.write?.originals !== "function") return null;
  const answer = await reading.client.write.originals(note === undefined ? {} : { note });
  if (answer?.ok !== true) return null;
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
