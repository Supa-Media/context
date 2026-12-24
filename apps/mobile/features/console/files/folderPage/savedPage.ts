/**
 * A page this browser opened before, drawn from its saved copy while the current one is read (`app.browser-copy`,
 * SUPA-272 option C). The owner's two terms (2026-12-22): the copy is **read-only until the current page arrives**, and
 * it is **labeled when it can't refresh**. `pageCache.ts` marks what came from a copy, `useFolderPage.ts` clears the
 * mark with a server read, and `useSavedPage` here turns the mark into a page with nothing on it that writes.
 *
 * Only a page somebody opened is kept, never one read ahead. A refusal drops every page of the workspace
 * (`pageCacheForget.ts` `orForget`).
 */

import { useEffect, useState } from "react";
import { getPageCopy, pageCopySession, putPageCopy, type PageCopyKey } from "../../../offline/pageCopies";
import type { FolderListSource } from "../listBlock/model";
import { projectsFolderNow } from "../jobIcons/jobFoldersNow";
import type { BotsNotes } from "./areas/useBotsFolder";
import {
  cachedFolder,
  pageCacheGeneration,
  pageParts,
  restoreParts,
  type PageParts,
} from "./pageCache";
import { baseOf, readOnlySource } from "./sourceBase";
import type { FolderNotes, FolderPageHost } from "./useFolderPage";

/** How long after a page's last part lands it is kept, so its words and sheets are in the copy too. */
export const KEEP_AFTER_MS = 2000;
/** How long rows may be drawn from a copy before the page says so. */
export const ROWS_WAIT_MS = 10_000;

/** A source's workspace and clearance, from `tabKey` (`<clearance>:<workspaceId>`); null where it keeps nothing. */
function keyOf(source: FolderListSource, folder: string): PageCopyKey | null {
  const at = source.tabKey?.indexOf(":") ?? -1;
  if (source.tabKey === undefined || at < 1 || folder === "") return null;
  return { scope: source.tabKey.slice(0, at), workspaceId: source.tabKey.slice(at + 1), folder };
}

const sessions = new WeakMap<FolderListSource, ReturnType<typeof pageCopySession>>();

/**
 * The browser session `source` reads in, noted the first time a page of it is opened rather than when one is saved: a
 * tab that has not heard of a sign-out in another would otherwise save under the session after it.
 */
function sessionOf(source: FolderListSource): ReturnType<typeof pageCopySession> {
  const base = baseOf(source);
  let session = sessions.get(base);
  if (session === undefined) {
    session = pageCopySession();
    sessions.set(base, session);
  }
  return session;
}

/** Draw `folder` from its saved copy, unless something newer is already here. */
export async function drawSavedPage(source: FolderListSource, folder: string): Promise<void> {
  const key = keyOf(source, folder);
  if (key === null) return;
  void sessionOf(source);
  if (cachedFolder(source, folder) !== undefined) return;
  const generation = pageCacheGeneration();
  const parts = await getPageCopy<PageParts>(key);
  if (parts === null || generation !== pageCacheGeneration() || !isParts(parts)) return;
  restoreParts(source, folder, parts);
}

function isParts(parts: PageParts): boolean {
  return Array.isArray(parts.read?.notes) && typeof parts.read.complete === "boolean" && Array.isArray(parts.bodies);
}

const keeping = new Map<string, ReturnType<typeof setTimeout>>();

/** Keep an opened page a moment from now, with whatever of it has landed by then. */
export function keepOpenedPage(source: FolderListSource, folder: string): void {
  const key = keyOf(source, folder);
  if (key === null) return;
  const session = sessionOf(source);
  const generation = pageCacheGeneration();
  // Per generation: one still waiting from before a clear, which will keep nothing, never holds up a new one.
  const name = JSON.stringify([key, generation]);
  if (keeping.has(name)) return;
  keeping.set(
    name,
    setTimeout(() => {
      keeping.delete(name);
      if (generation !== pageCacheGeneration()) return;
      const parts = pageParts(source, folder);
      if (parts === null) return;
      const { outside, ...rest } = parts;
      void putPageCopy(key, folder === projectsFolderNow() && outside !== undefined ? parts : rest, session);
    }, KEEP_AFTER_MS),
  );
}

const readOnlyHosts = new WeakMap<FolderPageHost, FolderPageHost>();

/** `host` with nothing left on it that writes: a page drawn from a copy offers no change at all. */
export function readOnlyHost(host: FolderPageHost): FolderPageHost {
  let made = readOnlyHosts.get(host);
  if (made === undefined) {
    const { source, tasks: _tasks, editing: _editing, comments: _comments, seat: _seat, botRun: _run, lifecycle, ...rest } = host;
    made = {
      ...rest,
      source: readOnlySource(source),
      ...(lifecycle === undefined
        ? {}
        : { lifecycle: { ...lifecycle, me: [], io: { ...lifecycle.io, write: () => Promise.reject(new Error("read_only_copy")) } } }),
    };
    readOnlyHosts.set(host, made);
  }
  return made;
}

export interface SavedPage {
  readonly host: FolderPageHost | undefined;
  readonly loaded: FolderNotes;
  /** A writer's page still drawn from its copy: what only a writer is shown keeps its room, with nothing to press. */
  readonly holding: boolean;
  /** The page is still a saved copy, and reading the current one failed: say so. */
  readonly cachedCopy: boolean;
}

/** The host and notes a folder page is drawn with: as given once every part is current, read-only until then. */
export function useSavedPage(host: FolderPageHost | undefined, read: FolderNotes, bots: BotsNotes, rowsSaved: boolean): SavedPage {
  const [rowsLate, setRowsLate] = useState(false);
  useEffect(() => {
    setRowsLate(false);
    if (!rowsSaved) return;
    const timer = setTimeout(() => setRowsLate(true), ROWS_WAIT_MS);
    return () => clearTimeout(timer);
  }, [rowsSaved]);
  const saved = read.saved || bots.saved || rowsSaved;
  return {
    host: host !== undefined && saved ? readOnlyHost(host) : host,
    loaded: saved ? { ...read, saved: true, canEdit: false } : read,
    holding: saved && host?.source.setProperty !== undefined,
    cachedCopy: (read.saved && read.stale) || (bots.saved && bots.stale) || (rowsSaved && rowsLate),
  };
}
