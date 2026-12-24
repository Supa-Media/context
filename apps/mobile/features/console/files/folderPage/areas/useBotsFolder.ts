/**
 * The bots folder's page: `bots/` beside the Areas folder lists every bot, and `bots/<bot>/` is that bot's page (the
 * owner, 2026-11-25: "top level bots yes", in place of the Areas folder's Bots and Mail tabs).
 *
 * A bot's page says which areas it holds, its caps there and its routines, so the page needs the Areas folder's notes
 * as well as its own: they are read once and drawn first from what an earlier read already holds (`pageCache.ts`).
 */

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { FolderListSource, ListNote } from "../../listBlock/model";
import { isServerRefusal } from "../../browser/errors";
import { useBrowserCopy } from "../../../../offline/browserCopy";
import { cachedFolder, folderIsSaved, readFolder, subscribePageCache } from "../pageCache";
import { drawSavedPage, forgetRefusedPages, keepOpenedPage } from "../savedPage";
import { botsFolder, botsFolderOfBot } from "./seat";

/**
 * What the folder at `folder` is: the bots folder (`bot` null), one bot's folder or one owner's (`bots/shyoh/muse`,
 * `bots/shyoh`: the folder, which the bots page tells apart by its cards), or neither (null).
 */
export function botsShelfOf(root: string, folder: string): { bot: string | null } | null {
  if (root === "") return null;
  if (folder === botsFolder(root)) return { bot: null };
  if (botsFolderOfBot(root, folder) !== null) return { bot: folder };
  return null;
}

export interface BotsNotes {
  readonly notes: readonly ListNote[] | null;
  /** The Areas folder's half came from this browser's saved copy and has not been read again: the page is read-only. */
  readonly saved: boolean;
  /** Reading that half again failed. */
  readonly stale: boolean;
}

/**
 * The page's own notes and the Areas folder's, each once; null until both have come. `round` is bumped to read again.
 */
export function useBotsFolderNotes(source: FolderListSource | undefined, root: string, active: boolean, notes: readonly ListNote[] | null, round = 0): BotsNotes {
  const [read, setRead] = useState<{ source: FolderListSource; root: string; notes: readonly ListNote[] } | null>(null);
  const browserCopy = useBrowserCopy();
  const [stale, setStale] = useState(false);
  const isSaved = () => active && browserCopy && folderIsSaved(source, root);
  const saved = useSyncExternalStore(subscribePageCache, isSaved, isSaved);
  useEffect(() => {
    if (!active || source === undefined) return;
    let current = true;
    if (round === 0) setStale(false);
    if (browserCopy) void drawSavedPage(source, root);
    // A copy already drawn stays when the read can't finish; it is said to be one, never emptied.
    const keptCopy = () => browserCopy && folderIsSaved(source, root);
    void readFolder(source, root, round > 0)
      .then((found) => {
        if (current && keptCopy()) return setStale(true);
        if (browserCopy) keepOpenedPage(source, root);
        if (current) setRead({ source, root, notes: found.notes });
      })
      .catch((error: unknown) => {
        if (isServerRefusal(error)) forgetRefusedPages(source);
        else if (keptCopy()) {
          if (current) setStale(true);
          return;
        }
        if (current) setRead({ source, root, notes: [] });
      });
    return () => {
      current = false;
    };
  }, [active, source, root, browserCopy, round]);
  const both = useMemo(() => {
    if (!active || source === undefined || notes === null) return null;
    const areas = read !== null && read.source === source && read.root === root ? read.notes : cachedFolder(source, root)?.notes;
    if (areas === undefined) return null;
    const held = new Set(notes.map((note) => note.path));
    return [...notes, ...areas.filter((note) => !held.has(note.path))];
    // `saved` flips when a saved copy is drawn, which `cachedFolder` then answers with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, source, root, notes, read, saved]);
  return { notes: both, saved, stale };
}
