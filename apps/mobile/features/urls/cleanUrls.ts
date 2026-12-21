import { useMemo } from "react";
import {
  CLEAN_URLS_FLAG,
  buildCleanPathIndex,
  isLosslessNotePath,
  resolveCleanNotePath,
  type CleanPathIndex,
  cleanConsolePath,
  cleanSitePath,
  isProtectedTopLevelSegment,
  normalizeNotePath,
  normalizeWorkspaceSlug,
} from "@context/shared/src/cleanUrls.cjs";
import { useFlagOrDefaultWhereConnected, useFlagWhereConnected } from "../flags/useFlag";

type Listings = Readonly<
  Record<string, { entries: readonly { kind: string; path: string }[] } | undefined>
>;

/**
 * The open workspace's stored-to-clean path map, from everything the file
 * browser knows: every listed file and folder, and the note-path index
 * (`linkPaths`). Rebuilt only when either changes. See `buildCleanPathIndex`
 * for why a clean path is looked up rather than re-derived.
 */
export function cleanPathIndexOf(listings: Listings, linkPaths: readonly string[]): CleanPathIndex {
  const entries: { path: string; kind: string }[] = [];
  for (const listing of Object.values(listings ?? {})) {
    if (listing === undefined) continue;
    for (const entry of listing.entries) entries.push({ path: entry.path, kind: entry.kind });
  }
  for (const path of linkPaths ?? []) entries.push({ path, kind: "file" });
  return buildCleanPathIndex(entries);
}

export function useCleanPathIndex(listings: Listings, linkPaths: readonly string[]): CleanPathIndex {
  return useMemo(() => cleanPathIndexOf(listings, linkPaths), [listings, linkPaths]);
}

/**
 * Env override for anonymous/public surfaces where no Convex session exists.
 * Off by default (`EXPO_PUBLIC_CLEAN_URLS` must be explicitly `"on"`).
 */
export function isCleanUrlsEnvOn(): boolean {
  // A literal `process.env.EXPO_PUBLIC_CLEAN_URLS`: Expo inlines only that exact form at
  // build time, so the optional-chained form stayed a runtime lookup and the preview's flag never read on.
  // No guard on the process global: a browser has none, so a guard read false on web.
  return process.env.EXPO_PUBLIC_CLEAN_URLS === "on";
}

/**
 * Whether Clean URLs (SUPA-233 Option A) are active for the current viewer.
 * Respects `urls.clean-urls` (including its `defaultOn: true` on initial render
 * and for signed-out public-website visitors, while honoring admin `off`
 * rollback for signed-in users) and `EXPO_PUBLIC_CLEAN_URLS="on"`.
 */
export function useCleanUrls(): boolean {
  const flag = useFlagWhereConnected(CLEAN_URLS_FLAG);
  return flag || isCleanUrlsEnvOn();
}

/**
 * Clean URLs state for public website routes (`/<handle>` and `/<handle>/...`).
 * Honors `urls.clean-urls`'s `defaultOn: true` on initial render and for
 * signed-out visitors (where `myFlags` returns `[]`) so bare `/<handle>`
 * URLs never redirect away to `/?page=<handle>`, while still honoring an admin
 * `off` rollback for signed-in users.
 */
export function usePublicCleanUrls(): boolean {
  const flag = useFlagOrDefaultWhereConnected(CLEAN_URLS_FLAG);
  return flag || isCleanUrlsEnvOn();
}

/** Reserved names that open sign-in rather than a site (`/sign-in`, `/sign-up`). */
const SIGN_IN_ALIASES: ReadonlySet<string> = new Set(["sign-in", "sign-up", "signin", "signup"]);

export function isSignInAlias(handle: string): boolean {
  return SIGN_IN_ALIASES.has(handle.toLowerCase());
}

/** How long a clean note address waits for the note-path index before it opens as given. */
export const NOTE_PATHS_WAIT_MS = 4_000;

/**
 * Whether a console address must hold back until the note-path index answers.
 *
 * Only an address the tree cannot resolve yet, and only one that is not
 * already its own clean form. A lossless path (`projects/x/about.md`) opens as
 * given at once: the index hands a lossless name to the stored item with that
 * exact name before any other claimant (`buildCleanPathIndex`), so if a note
 * is stored there, it is the note the address means (the one exception, a
 * folder whose name cleans to the same `.md` name, ranks first; the late
 * index then opens it). If none is, the late index still opens the note
 * the address does name. Before this, every
 * cold deep link waited for the whole workspace's path list, up to
 * NOTE_PATHS_WAIT_MS (Dev, 2026-12-21: notes took about 5 s to open).
 */
export function waitsForNoteIndex(options: {
  cleanUrls: boolean;
  requested: string | null;
  resolved: string | null;
  indexed: boolean | undefined;
}): boolean {
  const { cleanUrls, requested, resolved, indexed } = options;
  if (!cleanUrls || requested === null || resolved !== null || indexed !== false) return false;
  return !isLosslessNotePath(requested.replace(/^\/+|\/+$/g, ""));
}

/** The index after the wait: an answer that arrived stays; none yet settles empty. */
export function settleNotePaths(current: readonly string[] | null): readonly string[] {
  return current ?? [];
}

export type { CleanPathIndex };
export {
  CLEAN_URLS_FLAG,
  resolveCleanNotePath,
  cleanConsolePath,
  cleanSitePath,
  isProtectedTopLevelSegment,
  normalizeNotePath,
  normalizeWorkspaceSlug,
};
