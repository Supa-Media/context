import { useMemo, useRef } from "react";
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
import { useFlagOrDefaultWhereConnected } from "../flags/useFlag";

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

/**
 * `index`, still able to read back an address `before` could. A name on the
 * list now always comes first, and no link is made to an old one.
 */
export function readsFormerAddresses(index: CleanPathIndex, before: CleanPathIndex | null): CleanPathIndex {
  if (before === null) return index;
  return { toClean: index.toClean, toStored: new Map([...before.toStored, ...index.toStored]) };
}

/**
 * The index for one screen, which goes on reading the address it was opened at.
 *
 * A rename takes the old name off the list on the press, and the address moves
 * only once the server has answered. Unread in between, the clean address was
 * taken for a note of that literal name and opened as one: "Not found", with
 * the address left behind (SUPA-377).
 *
 * `contextId` is the workspace the listings are of, set together with them
 * (`useListings`): another workspace must not read the last one's addresses.
 * Empty listings do not tell of a switch, since a tree this tab already holds
 * can replace the old one with no empty screen between.
 */
export function useCleanPathIndex(
  contextId: string | null,
  listings: Listings,
  linkPaths: readonly string[],
): CleanPathIndex {
  const last = useRef<{ contextId: string | null; index: CleanPathIndex } | null>(null);
  return useMemo(() => {
    const before = last.current?.contextId === contextId ? last.current.index : null;
    const index = readsFormerAddresses(cleanPathIndexOf(listings, linkPaths), before);
    last.current = { contextId, index };
    return index;
  }, [contextId, listings, linkPaths]);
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
 * Whether Clean URLs (SUPA-233 Option A) are active for the current viewer:
 * `urls.clean-urls`, or `EXPO_PUBLIC_CLEAN_URLS="on"`.
 *
 * The flag's `defaultOn: true` answers until the viewer's own flags have, and
 * for a signed-out visitor, who has none. A signed-in viewer's answer wins
 * once it is here, so an admin's `off` still rolls it back. It has to be on
 * from the first render: read as off, `/console/<workspace>/<note>` is no
 * workspace's page, and a phone draws the note with no way back, no tab bar
 * and no tree for as long as the flags take, which offline is for good (Sayo,
 * 2026-12-18). On the public site, `/<handle>` was redirected away.
 */
export function useCleanUrls(): boolean {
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
