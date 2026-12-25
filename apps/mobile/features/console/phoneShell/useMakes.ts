import { useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { newNoteHere, quickNoteFolder } from "../ConsoleBottomBar";
import type { Dialog } from "../files/actions";
import { noteWriter } from "../files/noteWriter";
import { isUntitled } from "../files/untitled";
import { useNoteBarPresence } from "../presence/noteBarPresence";
import type { ConsoleData } from "../types";
import type { Makes } from "./makeMenu";
import { pickPhoto } from "./pickPhoto";

/** A new note's text with a picture under its empty title, for the title to be typed over. */
export const withPhoto = (text: string, target: string): string => `${text.trimEnd() === "#" ? "# " : text.trimEnd()}\n\n![[${target}]]\n`;

/** What the New key and the three dots over Notes can begin, for this person in this workspace. */
export function useMakes({ data, setBarDialog, onRecord }: { data: ConsoleData; setBarDialog: Dispatch<SetStateAction<Dialog>>; onRecord: (() => void) | null }): Makes {
  const presence = useNoteBarPresence() ?? undefined;
  const { files } = data;
  const latest = useRef(files);
  latest.current = files;
  /** A picture that is stored and has yet to be written into the note made for it. */
  const photo = useRef<{ target: string; not: string | null } | null>(null);
  const { path, status } = files.editor;
  useEffect(() => {
    const waits = photo.current;
    if (waits === null || path === null || path === waits.not || !isUntitled(path)) return;
    photo.current = null;
    noteWriter(files, presence)?.((text) => ({ text: withPhoto(text, waits.target) }));
  }, [files, path, status, presence]);

  const folder = quickNoteFolder(data);
  const addPhoto = async (into: string) => {
    const picked = await pickPhoto();
    if (picked === null) return;
    const stored = await latest.current.storeImage(picked);
    if ("error" in stored) return latest.current.say(stored.error);
    photo.current = { target: stored.target, not: latest.current.editor.path };
    latest.current.createUntitled(into, "note");
  };
  return {
    ...(files.canEdit
      ? {
          note: { onPress: () => newNoteHere(data, () => setBarDialog({ kind: "newNoteWhere" })), ...(folder === null ? {} : { onIntent: () => files.ensureListing(folder) }) },
          folder: () => setBarDialog({ kind: "newFolder", folder: "" }),
        }
      : {}),
    ...(onRecord === null ? {} : { record: onRecord }),
    ...(files.canEdit && folder !== null ? { photo: () => void addPhoto(folder) } : {}),
  };
}
