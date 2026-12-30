import { useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { newNoteHere, quickNoteFolder } from "../ConsoleBottomBar";
import type { Dialog } from "../files/actions";
import { noteWriter } from "../files/noteWriter";
import { standingAt } from "../files/notFound";
import { targetFolder } from "../files/tree";
import { isUntitled } from "../files/untitled";
import { useNoteBarPresenceWhenAsked } from "../presence/noteBarPresence";
import type { ConsoleData } from "../types";
import type { Makes } from "./makeMenu";
import { pickPhoto } from "./pickPhoto";

/** A new note's text with a picture under its empty title, for the title to be typed over. */
export const withPhoto = (text: string, target: string): string => `${text.trimEnd() === "#" ? "# " : text.trimEnd()}\n\n![[${target}]]\n`;

/** How long the new note may take to open before the photo is no longer meant for whatever opens. */
const NOTE_MS = 15_000;

/** What the phone's New key, its three dots over Notes and a computer's corner + can begin, for this person in this workspace. */
export function useMakes({ data, setBarDialog, onRecord }: { data: ConsoleData; setBarDialog: Dispatch<SetStateAction<Dialog>>; onRecord: (() => void) | null }): Makes {
  const presenceNow = useNoteBarPresenceWhenAsked();
  const { files } = data;
  const latest = useRef(files);
  latest.current = files;
  /** A picture that is stored and has yet to be written into the note made for it. */
  const photo = useRef<{ target: string; not: string | null; until: number } | null>(null);
  const { path, status } = files.editor;
  useEffect(() => {
    const waits = photo.current;
    if (waits === null || path === null || path === waits.not || !isUntitled(path)) return;
    photo.current = null;
    // The note never came, and this is another one, begun since.
    if (Date.now() > waits.until) return;
    noteWriter(files, presenceNow() ?? undefined)?.((text) => ({ text: withPhoto(text, waits.target) }));
  }, [files, path, status, presenceNow]);

  const folder = quickNoteFolder(data);
  /** The folder on screen, or the folder of the note on screen, and the workspace root at Home. */
  const here = targetFolder(files.listings, standingAt(files.selectedPath, files.notFound, files.listings));
  const addPhoto = async (into: string) => {
    const picked = await pickPhoto();
    if (picked === null) return;
    latest.current.say("Adding your photo.");
    const stored = await latest.current.storeImage(picked);
    if ("error" in stored) return latest.current.say(stored.error);
    photo.current = { target: stored.target, not: latest.current.editor.path, until: Date.now() + NOTE_MS };
    latest.current.createUntitled(into, "note");
  };
  const make = (kind: "sheet" | "drawing") => () => (folder === null ? setBarDialog({ kind: "newNoteWhere", make: kind }) : files.createUntitled(folder, kind));
  return {
    ...(files.canEdit
      ? {
          note: { onPress: () => newNoteHere(data, () => setBarDialog({ kind: "newNoteWhere" })), ...(folder === null ? {} : { onIntent: () => files.ensureListing(folder) }) },
          csv: make("sheet"),
          drawing: make("drawing"),
          folder: () => setBarDialog({ kind: "newFolder", folder: here }),
        }
      : {}),
    ...(onRecord === null ? {} : { record: onRecord }),
    ...(files.canEdit && folder !== null ? { photo: () => void addPhoto(folder) } : {}),
  };
}
