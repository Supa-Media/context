/**
 * Whether a source's own about.md has been read, which is what says what kind of source it is. Until it has, its page
 * and its card say nothing of the source or of its sync: they are loading, or say the notes could not be read
 * (SB-118: `data/usage` read "Not synced yet" while its notes were still on their way).
 *
 * A read of the data folder can land without being an answer (`features/offline/serverLists.ts`): empty and incomplete
 * where the server cannot answer yet, or with this about.md named in `missing`. Neither says the note is not there.
 */

import { useCallback, useEffect, useState } from "react";
import type { ListNote } from "../listBlock/model";
import type { FolderRead } from "../folderPage/pageCache";

/**
 * - `ready`: its about.md is here.
 * - `loading`: nothing has come yet.
 * - `failed`: the read got no answer.
 * - `unanswered`: a read landed that does not say whether the note is there.
 * - `unreadable`: a whole read has no about.md for it: sealed, held back, or never written.
 */
export type SourceNotes = "ready" | "loading" | "failed" | "unanswered" | "unreadable";

/** The data folder's notes: what is held, how the latest try went, and reading them again. */
export interface NotesRead {
  readonly read: FolderRead | undefined;
  readonly tried: "answered" | "failed" | undefined;
  readonly again: () => Promise<void>;
}

const saysNothingOf = (read: FolderRead, path: string) => !read.complete && (read.missing === undefined || read.missing.includes(path));

export function sourceNotes({ read, tried }: Pick<NotesRead, "read" | "tried">, aboutPath: string): SourceNotes {
  if (read?.notes.some((note) => note.path === aboutPath) === true) return "ready";
  if (tried === undefined) return "loading";
  if (read !== undefined && !saysNothingOf(read, aboutPath)) return "unreadable";
  return tried === "failed" ? "failed" : "unanswered";
}

/**
 * `next` over what was held: a refresh that cannot say whether a note is still there does not take it off the page.
 * A whole read, or one that leaves the note out without naming it as missing, does.
 */
export function holdNotes(held: FolderRead | undefined, next: FolderRead | undefined): FolderRead | undefined {
  if (held === undefined || next === undefined || next.complete || held === next) return next;
  const here = new Set(next.notes.map((note) => note.path));
  const kept: ListNote[] = held.notes.filter((note) => !here.has(note.path) && saysNothingOf(next, note.path));
  return kept.length === 0 ? next : { ...next, notes: [...next.notes, ...kept] };
}

/**
 * How long to wait before reading again, while the page still says it is loading. An answer that says nothing is asked
 * twice more. A whole read with no about.md is asked once more at once: it may be from before the source was made.
 */
export const NOTES_AGAIN_MS: Partial<Record<SourceNotes, readonly number[]>> = { unanswered: [1_000, 3_000], unreadable: [0] };

/** What a source's page draws: the source, the loading mark, "Couldn't load", or the source with no settings to read. */
export function useSourceNotes(notes: NotesRead, aboutPath: string | null): { state: "ready" | "loading" | "failed" | "unreadable"; retry: () => void } {
  const { again } = notes;
  const now = aboutPath === null ? "ready" : sourceNotes(notes, aboutPath);
  const [asked, setAsked] = useState<{ path: string | null; times: number }>({ path: aboutPath, times: 0 });
  const times = asked.path === aboutPath ? asked.times : 0;
  const [retrying, setRetrying] = useState<string | null>(null);
  const wait = NOTES_AGAIN_MS[now]?.[times];
  useEffect(() => {
    if (wait === undefined) return;
    let current = true;
    const timer = setTimeout(() => {
      void again().then(() => {
        if (current) setAsked({ path: aboutPath, times: times + 1 });
      });
    }, wait);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [wait, times, aboutPath, again]);
  const retry = useCallback(() => {
    setRetrying(aboutPath);
    void again().then(() => {
      setAsked({ path: aboutPath, times: 0 });
      setRetrying(null);
    });
  }, [again, aboutPath]);
  if (now === "ready") return { state: "ready", retry };
  if (wait !== undefined || now === "loading" || (retrying !== null && retrying === aboutPath)) return { state: "loading", retry };
  return { state: now === "unreadable" ? "unreadable" : "failed", retry };
}
