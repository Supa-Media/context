import type { NotePage, NoteQueryInput, NoteRow } from "@context/sdk";
import { answerLocally } from "@context/sdk/localQuery.js";
import { FRONT_NOTES } from "../../../mcp/src/lists/grammar.js";
import type { ListNote } from "../console/files/listBlock/model";
import { currentEpoch } from "./epoch";
import type { FolderListInputs } from "./folderListSource";
import { readIndex } from "./mirror";
import { mirroredListNotes } from "./mirrorLists";
import type { MirrorStore } from "./mirrorStoreCore";

export interface DeviceReads {
  queryNotes(input: NoteQueryInput): Promise<NotePage | null>;
  loadFront(folders: readonly string[]): Promise<readonly ListNote[] | null>;
}

type Inputs = Pick<FolderListInputs, "workspaceId" | "scope" | "openMirror">;

export function deviceReads({ workspaceId, scope, openMirror }: Inputs): DeviceReads {
  const epoch = currentEpoch();
  async function fromCopy<T>(read: (store: MirrorStore) => Promise<T | null>): Promise<T | null> {
    try {
      const store = await openMirror();
      if (!store || epoch !== currentEpoch()) return null;
      // A single write can create an index before the first complete listing.
      if ((await readIndex(store, scope, workspaceId))?.listedComplete !== true) return null;
      const result = await read(store);
      return epoch === currentEpoch() ? result : null;
    } catch {
      return null;
    }
  }

  return {
    queryNotes: (input) => fromCopy(async store => {
      const folder = input.folder.replace(/\/$/, "");
      const listed = await mirroredListNotes(store, scope, workspaceId, folder, true, 1);
      if (!listed?.complete || !listed.notes.every((note): note is NoteRow => note.noteId !== undefined)) return null;
      return answerLocally(listed.notes, input);
    }),
    loadFront: (folders) => fromCopy(async store => {
      const fronts: ListNote[] = [];
      for (const folder of folders) {
        const listed = await mirroredListNotes(store, scope, workspaceId, folder, false, 1);
        const front = (path: string) => FRONT_NOTES.includes(path.slice(path.lastIndexOf("/") + 1));
        if (!listed || (!listed.complete && (!listed.missing || listed.missing.some(front)))) return null;
        for (const note of listed.notes) if (front(note.path)) fronts.push(note);
      }
      return fronts;
    }),
  };
}
