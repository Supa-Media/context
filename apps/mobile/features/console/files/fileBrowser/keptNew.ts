/**
 * The new notes only this device holds: the names they keep, and the
 * registration that lets Save create one (SUPA-391).
 */
import type { MutableRefObject } from "react";
import type { OfflineNotes } from "../../../offline/offlineNotes/contract";
import { baseName, joinPath, parentPath } from "../paths";
import type { FolderListing } from "../types";
import { untitledName } from "../untitled";
import { heldElsewhere } from "./newNoteLocks";
import type { UnsentCreates } from "./unsentNotes";

type Listings = Readonly<Record<string, FolderListing | undefined>>;

/** The names in `folder` that words on this device, or another tab's new note, already have. */
export async function keptNames(offline: OfflineNotes, workspaceId: string, folder: string): Promise<string[]> {
  const [drafts, held] = await Promise.all([offline.keptNewNotes(), heldElsewhere(workspaceId)]);
  return [...drafts.map((draft) => draft.path), ...held].filter((path) => parentPath(path) === folder).map(baseName);
}

export interface KeptDeps {
  unsentCreates: MutableRefObject<UnsentCreates>;
  listingsRef: MutableRefObject<Listings>;
}

/**
 * A kept note reopened after its tab closed: Save creates it, and a name taken
 * meanwhile moves it to the next one rather than over somebody's note.
 */
export function registerKept(path: string, taken: readonly string[], deps: KeptDeps): void {
  const folder = parentPath(path);
  const forget = (at: string) => () => { deps.unsentCreates.current.delete(at); };
  const register = (at: string, refused: readonly string[]) => {
    deps.unsentCreates.current.set(at, {
      discard: forget(at),
      landed: () => {},
      retarget: () => {
        if (refused.length >= 5) return null;
        const tried = [...refused, baseName(at)];
        const next = joinPath(folder, untitledName(deps.listingsRef.current, folder, "note", new Date(), [...taken, ...tried]));
        register(next, tried);
        return next;
      },
      refusal: () => new Error("You can't add notes to this folder."),
    });
  };
  register(path, []);
}
