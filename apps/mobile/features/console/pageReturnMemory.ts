/**
 * What Notes and Mail remember so coming back does not rebuild them (SUPA-527).
 *
 * Memory only: a reload starts empty, and every clear of this device's copy — signing out, switching account, leaving
 * or losing a workspace (`offline/forget.ts`) — forgets it, so nothing read or typed under one session is drawn in the
 * next. Each entry belongs to one workspace, one clearance (`offline/keys.ts` `CacheScope`) and one reader, and a
 * handle made before a clear writes nothing after it (`offline/epoch.ts` for sign-out and account switch, and a round
 * per key for a workspace that was left or lost).
 *
 * Kept here:
 *
 *  - **Mail compose drafts**, by the box they were typed in (`useDrafts`). They are somebody's own words and are never
 *    dropped as stale; the forget calls above end them with everything else.
 *  - **Mail's last address**, so the Mail button opens the page that was last on screen (`MailRouteContext.tsx`).
 *  - **Scroll offsets** for Notes and Mail scrollers. Where the page is drawn from content, the offset is kept with a
 *    stamp of the content it was read on and restored only while the stamp still matches: a page whose content
 *    changed while away opens at its top rather than at an offset that now points into other words — memory reuse is
 *    reverted on stale content. A scroller put back at the top drops its entry.
 */

import { currentEpoch } from "../offline/epoch";
import { visibilityTierForRole } from "./visibility";
import type { CacheScope } from "../offline/keys";
import type { Draft } from "./mail/app/data/compose";
import type { MailAddress } from "./appDoors/mail/address";

/** The page-return state of one workspace, clearance and reader. */
export interface PageReturn {
  /** Where the scroller `key` was left, when the stamp of its content still matches; null when none is kept or it is stale. */
  scroll(key: string, stamp: string): number | null;
  /** Keep where scroller `key` is now; `y` at the top drops any entry, and a new stamp replaces the old one. */
  keepScroll(key: string, y: number, stamp: string): void;
  /** Mail drafts typed in this workspace; null when there are none kept. */
  drafts(): Readonly<Record<string, Draft>> | null;
  /** Keep the Mail drafts as they are now. */
  keepDrafts(drafts: Readonly<Record<string, Draft>>): void;
  /** The Mail address last on screen here, or null. */
  address(): MailAddress | null;
  /** Keep the Mail address last on screen. */
  keepAddress(address: MailAddress): void;
}

interface Kept {
  /** The session it was kept in: a new session never reads what an ended one left, even before the clear runs. */
  readonly epoch: number;
  readonly scroll: Map<string, { y: number; stamp: string }>;
  drafts: Readonly<Record<string, Draft>>;
  address: MailAddress | null;
}

/** Scrollers remembered at most, oldest forgotten first: a session scrolls a few hundred pages at most. */
const MAX_SCROLLS = 200;

const kept = new Map<string, Kept>();
/** How often each key was forgotten: a handle made before that may write nothing after it. */
const forgotten = new Map<string, number>();

const SEP = "\u001f";
const keyOf = (workspaceId: string, scope: CacheScope, me: string): string => `${workspaceId}${SEP}${scope}${SEP}${me}`;

const VIEWS: readonly string[] = ["inbox", "team", "asks", "closed", "tex"];

/** An address whole enough to open: a shape written by an older build of this file is then no address at all. */
function wholeAddress(address: unknown): address is MailAddress {
  if (typeof address !== "object" || address === null) return false;
  const { view, note, thread, page, to, find } = address as Record<string, unknown>;
  return (
    typeof view === "string" &&
    VIEWS.includes(view) &&
    [note, thread, page, to, find].every((each) => each === null || typeof each === "string")
  );
}

/** The note page's return state while the flag is on: null when off, no page, an unknown role or no reader. */
export function notePageReturn(
  on: boolean,
  page: { id: string; role?: string | null } | null | undefined,
  me: string | undefined,
): PageReturn | null {
  const tier = visibilityTierForRole(page?.role);
  return on && page != null && tier !== "unknown" && me !== undefined && me !== ""
    ? pageReturnFor(page.id, tier, me)
    : null;
}

/**
 * One handle per scoped key while its epoch and forgotten-round stand still.
 *
 * Callers hold the handle in memoized effects and hooks: a new object on every read would re-run them (and re-arm a
 * pending scroll restore) on ordinary re-renders. A clear ends the handle by bumping its round or the session epoch,
 * so the next call builds a fresh one and the old one still writes nothing.
 */
const handles = new Map<string, { epoch: number; round: number; handle: PageReturn }>();

export function pageReturnFor(workspaceId: string, scope: CacheScope, me: string): PageReturn {
  const key = keyOf(workspaceId, scope, me);
  const epoch = currentEpoch();
  const round = forgotten.get(key) ?? 0;
  forgotten.set(key, round);
  const held = handles.get(key);
  if (held !== undefined && held.epoch === epoch && held.round === round) return held.handle;
  const over = (): boolean => currentEpoch() !== epoch || (forgotten.get(key) ?? 0) !== round;
  const here = (make: boolean): Kept | undefined => {
    if (over()) return undefined;
    let entry = kept.get(key);
    if (entry !== undefined && entry.epoch !== epoch) {
      // Left from a session that has ended: never read, and replaced on the next write.
      kept.delete(key);
      entry = undefined;
    }
    if (entry === undefined && make) {
      entry = { epoch, scroll: new Map(), drafts: {}, address: null };
      kept.set(key, entry);
    }
    return entry;
  };
  const handle: PageReturn = {
    scroll(scroller, stamp) {
      const entry = here(false);
      const found = entry?.scroll.get(scroller);
      if (found === undefined) return null;
      if (found.stamp !== stamp) {
        // The page is not drawing what it drew when the offset was kept: revert the reuse.
        entry!.scroll.delete(scroller);
        return null;
      }
      return found.y;
    },
    keepScroll(scroller, y, stamp) {
      const entry = here(true);
      if (entry === undefined) return;
      entry.scroll.delete(scroller);
      if (!Number.isFinite(y) || y <= 0) return;
      entry.scroll.set(scroller, { y, stamp });
      if (entry.scroll.size > MAX_SCROLLS) entry.scroll.delete(entry.scroll.keys().next().value as string);
    },
    drafts() {
      const entry = here(false);
      if (entry === undefined || Object.keys(entry.drafts).length === 0) return null;
      return entry.drafts;
    },
    keepDrafts(drafts) {
      const entry = here(true);
      if (entry === undefined) return;
      entry.drafts = { ...drafts };
    },
    address() {
      const address = here(false)?.address ?? null;
      return wholeAddress(address) ? address : null;
    },
    keepAddress(address) {
      const entry = here(true);
      if (entry !== undefined && wholeAddress(address)) entry.address = { ...address };
    },
  };
  handles.set(key, { epoch, round, handle });
  return handle;
}

function forget(taken: (key: string) => boolean): void {
  for (const key of [...kept.keys()]) if (taken(key)) kept.delete(key);
  for (const [key, round] of [...forgotten]) if (taken(key)) forgotten.set(key, round + 1);
  for (const key of [...handles.keys()]) if (taken(key)) handles.delete(key);
}

const startsWith = (workspaceId: string) => (key: string) => key.startsWith(`${workspaceId}${SEP}`);

/** Sign-out and account switch: everything, whoever read it. */
export const forgetPageReturn = (): void => forget(() => true);
/** Leaving a workspace: its kept pages, whoever read them. */
export const forgetPageReturnOf = (workspaceId: string): void => forget(startsWith(workspaceId));
/** Workspaces this person is no longer in (removed from, or deleted): their kept pages go too. */
export const forgetPageReturnExcept = (known: readonly string[]): void => forget((key) => !known.some((id) => startsWith(id)(key)));
