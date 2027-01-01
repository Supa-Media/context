import { useMemo } from "react";
import { useAction } from "convex/react";
import { useEntryMoves } from "../../files/useEntryMoves";
import { useReadNote } from "../../files/useReadNote";
import { toFileError } from "../../files/browser/errors";
import { useWriteNote } from "../../files/useWriteNote";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import type { Dialog } from "../../files/actions";
import type { FileBrowser } from "../../files/browser";
import { announceBucketWrite } from "../../files/bucketWrites";
import type { FolderListSource } from "../../files/listBlock/model";
import type { ListWriteBack } from "../../../offline/folderListSource";
import type { TaskHost } from "../../files/folderPage/tasks/taskHost";
import { taskWriteIO } from "../../files/folderPage/tasks/taskWrites";
import { copyTargetFor } from "../../files/shareDialog/copyTarget";

type NoteRead = { path: string; encrypted?: boolean; text?: string | null; etag?: string | null };

/** One note changed in place: written back only over the version that was read, or the reason it wasn't. */
export function noteEdit(
  read: (at: { path: string }) => Promise<NoteRead>,
  write: (note: { path: string; text: string; expectedEtag: string }) => Promise<unknown>,
  told: (path: string) => void,
) {
  return async (path: string, change: (text: string) => string | null): Promise<string | null> => {
    try {
      const note = await read({ path });
      if (note.path !== path) return "That note isn’t there any more.";
      if (note.encrypted || typeof note.text !== "string") return "That note is encrypted, so it can only be changed from inside it.";
      if (!note.etag) return "The note’s version is missing. Try again.";
      const text = change(note.text);
      if (text === null) return "That change couldn’t be made.";
      if (text !== note.text) {
        await write({ path, text, expectedEtag: note.etag });
        told(path);
      }
      return null;
    } catch (error) {
      return toFileError(error).message;
    }
  };
}

/**
 * What a project's List and its side panel add, nest and move tasks with —
 * the one road for both: the console's own
 * `writeNote` (with no version, so it never replaces a note), `moveEntry`
 * (which rewrites every link to what moved) and `trashEntry` (how an added
 * task is undone), through `taskWriteIO`; the file browser's toast for the
 * Undo; its listings, read again; its archive dialog; and the share sheet's
 * Copy link, for an owner.
 *
 * Undefined where the console cannot write or there is no notes source to
 * write properties through — a member, a visitor, the landing page's demo —
 * and the List then offers none of it.
 */
export function useTaskHost(
  files: FileBrowser,
  workspaceId: string | null | undefined,
  source: (FolderListSource & ListWriteBack) | undefined,
  setDialog: (dialog: Dialog) => void,
): TaskHost | undefined {
  const readNote = useReadNote({ peek: true });
  const writeNote = useWriteNote();
  const { moveEntry, trashEntry } = useEntryMoves();
  const createDirectory = useAction(api.functions.files.createDirectory);
  const { canEdit, canShare, say, ensureListing, copyShareLink, openLinkPaths, mayMove, macSharing } = files;
  const setProperties = source?.setProperties;
  const remember = source?.remember;
  return useMemo(() => {
    if (!canEdit || workspaceId == null) return undefined;
    const id = workspaceId as Id<"workspaces">;
    // Each announced once it has landed, so the rest of the console reloads what it changed too.
    const told = (path: string) => announceBucketWrite({ workspaceId, path });
    const io = taskWriteIO({
      workspaceId: id,
      writeNote: async (args) => {
        const written = await writeNote(args);
        told(written.path);
        return written;
      },
      moveEntry: async (args) => {
        const moved = await moveEntry(args);
        told(args.from);
        told(args.to);
        return moved;
      },
      trashEntry: async (args) => {
        const trashed = await trashEntry(args);
        told(args.path);
        return trashed;
      },
      createDirectory: async (args) => {
        const made = await createDirectory(args);
        told(args.path);
        return made;
      },
      setProperties,
    });
    if (io === null) return undefined;
    return {
      io: {
        ...io,
        edit: noteEdit(({ path }) => readNote({ workspaceId: id, path }), (write) => writeNote({ workspaceId: id, ...write }), told),
      },
      say,
      ...(mayMove === undefined ? {} : { mayMove }),
      ...(remember === undefined ? {} : { remember }),
      refresh: (folders) => {
        for (const folder of new Set(folders)) ensureListing(folder, true);
      },
      archive: (paths) => setDialog(paths.length === 1 ? { kind: "archive", path: paths[0]! } : { kind: "archiveMany", paths: [...paths] }),
      ...(canShare && macSharing === undefined
        ? {
            copyLink: (path: string) =>
              void copyShareLink(copyTargetFor(path, openLinkPaths)).then(({ message }) => {
                if (message !== null) say(message);
              }),
          }
        : {}),
    };
  }, [canEdit, canShare, macSharing, workspaceId, readNote, writeNote, moveEntry, trashEntry, createDirectory, setProperties, remember, say, ensureListing, copyShareLink, openLinkPaths, mayMove, setDialog]);
}
