import { isTextFilePath } from "@context/shared/src/fileKinds.cjs";
import { errorWords } from "../browser/errorWords";
import { findEntry } from "../tree";
import type { NoticeKind } from "../quietLines";
import type { FolderListing } from "../types";

/**
 * A press on a picture, a PDF or any other file in the tree: handed to the computer to open, and the note on screen
 * stays where it is. `false` for anything the editor opens itself, and wherever files cannot be opened yet.
 */
export function openedAsFile(
  open: ((path: string) => Promise<string>) | undefined,
  listings: Readonly<Record<string, FolderListing | undefined>>,
  path: string,
  say: (words: string, kind?: NoticeKind) => void,
): boolean {
  if (open === undefined || isTextFilePath(path) || findEntry(listings, path)?.kind !== "file") return false;
  void open(path).then((words) => say(words, "done"), (error: unknown) => say(errorWords(error, "That file did not open. Try again.")));
  return true;
}
