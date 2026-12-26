/**
 * The changes somebody has made to a workspace's organization and not published, and a publish that is under way.
 * Kept here for each workspace, not in the page: opening a note or Agent Mail closes the app, and coming back has to
 * find the same changes. In memory only, so a reload asks first (`useKeepDraft`), and signing out forgets it.
 */
import { useCallback, useSyncExternalStore } from "react";
import type { OrgEdit } from "./edits";
import type { OrgModel } from "./model";
import type { PublishStep } from "./publishPlan";

export interface Stuck {
  /** Every step of the publish that stopped, and what of it is left. */
  readonly steps: readonly PublishStep[];
  readonly left: readonly PublishStep[];
  readonly said: string;
  /** It stopped at a note somebody else changed, so pressing again is a yes to writing over that. */
  readonly changed: boolean;
}

export interface OrgDraft {
  readonly edits: readonly OrgEdit[];
  readonly busy: boolean;
  readonly stuck: Stuck | null;
  /**
   * What is being published, drawn from the press until the notes have been read again: notes that land one by one must
   * not be drawn with the same change on top.
   */
  readonly settling: OrgModel | null;
  /** How many publishes have gone through, so a page opened while one ran reads again. */
  readonly published: number;
  /** The folders the last publish moved, so the open note going along is not taken for somebody choosing another. */
  readonly moves: readonly { readonly from: string; readonly to: string }[];
}

const EMPTY: OrgDraft = { edits: [], busy: false, stuck: null, settling: null, published: 0, moves: [] };
const drafts = new Map<string, OrgDraft>();
/** Goes up when everything is forgotten, so a publish still running for the account that left stops there. */
let era = 0;
export const orgDraftEra = (): number => era;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const orgDraft = (workspaceId: string): OrgDraft => drafts.get(workspaceId) ?? EMPTY;
export function setOrgDraft(workspaceId: string, change: (was: OrgDraft) => Partial<OrgDraft>): void {
  const was = orgDraft(workspaceId);
  drafts.set(workspaceId, { ...was, ...change(was) });
  tell();
}
/** Another account in this tab must never publish what this one drafted; `workspaceId` forgets one somebody has left. */
export function forgetOrgDrafts(workspaceId?: string): void {
  era += 1;
  if (workspaceId === undefined) drafts.clear();
  else drafts.delete(workspaceId);
  tell();
}
export function useOrgDraft(workspaceId: string): OrgDraft {
  const read = useCallback(() => orgDraft(workspaceId), [workspaceId]);
  return useSyncExternalStore(subscribe, read, read);
}
