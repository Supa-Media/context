import type { FolderListSource, ListNote } from "@context/bots/host/folder";
import { readNotesUnder, useNotesUnder } from "./useNotesUnder";

/** The page's depth limit stops above helpers; read only the open bot's folder. */
export function helperFolder(cardPath: string): string {
  return `${cardPath.slice(0, cardPath.lastIndexOf("/") + 1)}helpers`;
}

export const readBotHelperNotes = (source: FolderListSource, cardPath: string): Promise<readonly ListNote[] | null> => readNotesUnder(source, helperFolder(cardPath));

export const useBotHelperNotes = (source: FolderListSource | undefined, cardPath: string | undefined, notes: readonly ListNote[]): readonly ListNote[] =>
  useNotesUnder(source, cardPath === undefined ? null : helperFolder(cardPath), notes);
