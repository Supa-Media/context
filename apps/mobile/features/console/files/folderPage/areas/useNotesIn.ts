/** The notes under a few folders, for a panel that reads folders its page doesn't hold. */

import { useEffect, useState } from "react";
import { readFolder } from "../pageCache";
import { isReadCancelled } from "../../folderReadQueue";
import type { FolderListSource, ListNote } from "../../listBlock/model";

const NONE: readonly ListNote[] = [];

/** The notes under each of `folders`, read again when the source says they changed. Null until the first read. */
export function useNotesIn(source: FolderListSource | undefined, folders: readonly string[]): readonly ListNote[] | null {
  const [notes, setNotes] = useState<readonly ListNote[] | null>(null);
  const [round, setRound] = useState(0);
  const key = folders.join("\n");
  useEffect(() => source?.subscribe?.(() => setRound((n) => n + 1)), [source]);
  useEffect(() => {
    if (source === undefined || key === "") return;
    let live = true;
    void Promise.all(key.split("\n").map((folder) => readFolder(source, folder, round > 0).then((read) => read.notes, (error: unknown) => {
      if (isReadCancelled(error)) throw error;
      return NONE;
    }))).then((reads) => {
      if (live) setNotes([...new Map(reads.flat().map((note) => [note.path, note])).values()]);
    }, () => {});
    return () => {
      live = false;
    };
  }, [source, key, round]);
  return notes;
}
