/**
 * The areas' own notes for the org chart: every `about.md` beneath the Areas folder, in one read.
 *
 * Not the folder page's read (`pageCache.ts` `readFolder`): that one stops two levels down, and an area can sit deeper,
 * so its position would be drawn as responsible for less than it is, with nothing saying so (found signed in on
 * 2026-12-24: 27 of 47 areas drawn).
 *
 * What was read last is kept while the source lives, so opening the chart again draws at once and reads behind it.
 */
import { useEffect, useState } from "react";
import type { FolderListSource, ListNote } from "@context/organization/host/notes";

export type AreaNotes =
  | { readonly kind: "loading" }
  /** Nothing to read them from: the chart draws its positions alone. */
  | { readonly kind: "none" }
  /** The read failed: the chart draws its positions and says the areas are not there. */
  | { readonly kind: "failed" }
  | { readonly kind: "ready"; readonly notes: readonly ListNote[] };

const LOADING: AreaNotes = { kind: "loading" };
const NONE: AreaNotes = { kind: "none" };
const kept = new WeakMap<FolderListSource, Map<string, AreaNotes>>();

const keptFor = (source: FolderListSource | undefined, folder: string): AreaNotes =>
  source === undefined ? NONE : (kept.get(source)?.get(folder) ?? LOADING);

/** Reads them now and keeps what came; the same rules as the page's own reads. */
export async function readAreaNotes(source: FolderListSource, folder: string, current: () => boolean = () => true): Promise<boolean> {
  const list = await (source.loadAbouts?.(folder) ?? source.load(folder, true)).catch(() => null);
  if (!current()) return false;
  const before = keptFor(source, folder);
  // A read that fails, or answers nothing whole, never empties areas already drawn.
  if ((list === null || (!list.complete && list.notes.length === 0)) && before.kind === "ready") return false;
  const folders = kept.get(source) ?? new Map<string, AreaNotes>();
  kept.set(source, folders.set(folder, list === null ? { kind: "failed" } : { kind: "ready", notes: list.notes }));
  return true;
}

/** `round`: a new number reads again now, for a page that has just written some of them itself. */
export function useAreaNotes(source: FolderListSource | undefined, folder: string, round = 0): AreaNotes {
  const [, setLanded] = useState(0);
  useEffect(() => {
    if (source === undefined) return;
    let current = true;
    let asked = 0;
    const read = async () => {
      const mine = (asked += 1);
      // Only the newest ask is drawn: an older one may answer after it with what has since changed.
      if (await readAreaNotes(source, folder, () => current && mine === asked)) setLanded((count) => count + 1);
    };
    void read();
    const stop = source.subscribe?.(() => void read());
    return () => {
      current = false;
      stop?.();
    };
  }, [source, folder, round]);
  return keptFor(source, folder);
}
