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
  /** What was just published, drawn until the notes have been read again, so nothing jumps back. */
  readonly settling: OrgModel | null;
}

const EMPTY: OrgDraft = { edits: [], busy: false, stuck: null, settling: null };
const drafts = new Map<string, OrgDraft>();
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
  if (workspaceId === undefined) drafts.clear();
  else drafts.delete(workspaceId);
  tell();
}
export function useOrgDraft(workspaceId: string): OrgDraft {
  const read = useCallback(() => orgDraft(workspaceId), [workspaceId]);
  return useSyncExternalStore(subscribe, read, read);
}
