/** The bytes behind what a message names, and the pictures of a whole thread. */

import { useContext } from "react";
import { splitAttached, type AttachedFile } from "@context/shared/src/noteFiles.cjs";
import { heldHere, type FilesPort, type Held } from "../data/attachments";
import { FilesContext, NoteContext } from "./filesPort";
import type { Shown } from "./usePicture";

export const openFile = async (port: FilesPort | null, note: string | null, leaf: string): Promise<Held | null> => heldHere(leaf) ?? (port === null || !note ? null : await port.read(note, leaf).catch(() => null));

/** The pictures of these messages, in the order they came, for one viewer that goes through them all. One sent twice is there once. */
export function useShown(texts: readonly string[]): Shown[] {
  const port = useContext(FilesContext);
  const note = useContext(NoteContext);
  const files = new Map(texts.flatMap((text) => splitAttached(text).files).filter((file) => file.picture).map((file) => [file.leaf, file]));
  return [...files.values()].map((file) => shownOf(file, port, note));
}

export const shownOf = (file: AttachedFile, port: FilesPort | null, note: string | null): Shown => ({ key: file.leaf, name: file.name, load: () => openFile(port, note, file.leaf) });
