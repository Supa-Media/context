/**
 * `move_note` from one context to another the caller can write.
 *
 * Every workspace keeps its notes under their ids, so a move into another
 * workspace is the control plane's engine (`acrossKeyed.js`): the note lands
 * as a new note in the destination and the source's goes to its trash. Who
 * may move what is decided there. No path is read or retired here, and a
 * store with no engine refuses.
 */

import { inOwnFolder, isPlumbing } from "../../privacy/engine.js";
import { moveNoteAcrossKeyed } from "./acrossKeyed.js";
import { normalizePath } from "../../notes/paths.js";
import { toolError } from "../results.js";

export async function toolMoveNoteAcrossContexts(
  sourceStore,
  sourceSession,
  destinationSession,
  sourceArg,
  destinationArg,
  expectedSourceEtag
) {
  const source = normalizePath(sourceArg);
  const destination = normalizePath(destinationArg);
  if (!source || !destination || !source.endsWith(".md") || !destination.endsWith(".md")) {
    return toolError("invalid path (source and destination must end in .md)");
  }
  if (isPlumbing(source) || isPlumbing(destination)) return toolError("that path is reserved: pick another path outside Context's own files");
  // A bot's own folder is readable to its own run (`privacy/engine.js` `inOwnFolder`) and leaves with nobody.
  if (sourceSession.scope !== "private" && inOwnFolder(source, sourceSession.grantedGroups)) return toolError("a bot's own folder stays in this workspace: ask its person to move the note");
  return await moveNoteAcrossKeyed(sourceStore, sourceSession, destinationSession, source, destination, expectedSourceEtag);
}
