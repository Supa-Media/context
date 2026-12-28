/**
 * The new notes only this device holds: the names they keep, and the
 * registration that lets Save create one (SUPA-391).
 */
import type { MutableRefObject } from "react";
import type { OfflineNotes } from "../../../offline/offlineNotes/contract";
import { NameTaken } from "../../../offline/keptNew";
import { baseName, joinPath, parentPath } from "../paths";
import type { FolderListing } from "../types";
import { untitledName } from "../untitled";
import { heldElsewhere } from "./newNoteLocks";
import type { UnsentCreate, UnsentCreates } from "./unsentNotes";

type Listings = Readonly<Record<string, FolderListing | undefined>>;

/** The names in `folder` that words on this device, or another tab's new note, already have. */
export async function keptNames(offline: OfflineNotes, workspaceId: string, folder: string): Promise<string[]> {
  const [drafts, held] = await Promise.all([offline.draftPaths(), heldElsewhere(workspaceId)]);
  return [...drafts, ...held].filter((path) => parentPath(path) === folder).map(baseName);
}

export interface KeptDeps {
  unsentCreates: MutableRefObject<UnsentCreates>;
  listingsRef: MutableRefObject<Listings>;
  offlineRef: MutableRefObject<OfflineNotes>;
  workspaceId: string;
}

/**
 * A kept note reopened after its tab closed: Save creates it, and a name taken
 * meanwhile moves it to the next one rather than over somebody's note.
 */
export function registerKept(path: string, deps: KeptDeps): void {
  const folder = parentPath(path);
  const forget = (at: string) => () => { deps.unsentCreates.current.delete(at); };
  const register = (at: string, refused: readonly string[]) => {
    deps.unsentCreates.current.set(at, {
      discard: forget(at),
      landed: () => {},
      retarget: async () => {
        if (refused.length >= 5) return null;
        // Read now, not when the note was opened: another tab may have taken a name since.
        const taken = await keptNames(deps.offlineRef.current, deps.workspaceId, folder).catch(() => []);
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

/**
 * Stores a new note's words under the next free name, before anything moves
 * there or is saved there. A name `storeDraft` refuses for holding other words
 * is skipped. `stored` is false when this device could not write at all: the
 * caller then keeps the copy under the old name. Null: no name was free.
 */
export async function storeUnderFreeName(
  device: OfflineNotes,
  unsentCreates: MutableRefObject<UnsentCreates>,
  unsent: UnsentCreate,
  text: string,
): Promise<{ to: string; stored: boolean } | null> {
  let current = unsent;
  let held: string | null = null;
  for (;;) {
    const to = await current.retarget();
    if (to === null) {
      if (held !== null) {
        current.discard();
        unsentCreates.current.delete(held);
      }
      return null;
    }
    const next = unsentCreates.current.get(to)!;
    try {
      await device.storeDraft({ path: to, text, baseEtag: null, savedAt: Date.now() });
      return { to, stored: true };
    } catch (error) {
      if (!(error instanceof NameTaken)) return { to, stored: false };
    }
    // The last refused name stays held until the next `retarget` or the discard above lets it go.
    unsentCreates.current.delete(to);
    current = next;
    held = to;
  }
}
