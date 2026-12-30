import { createContext, useEffect, type Dispatch, type SetStateAction } from "react";

import { unseenCount, type SharedItem } from "./sharedInbox";
import { useSharedMarker } from "./useSharedMarker";
import { useSharedWithMe } from "./useSharedWithMe";

/**
 * What the account menu needs to draw the @shared row (whether anything is
 * new), and what @shared's sidebar lists: the rows and when you last looked.
 */
export interface SharedEntry {
  unseen: number;
  /** `undefined` while loading. */
  items?: SharedItem[];
  /** `null` = never opened, `undefined` = loading. */
  seenAt?: number | null;
  markSeen?: (fallback: () => Promise<unknown>) => Promise<unknown>;
  onRetry?: () => void;
}

/** The page reads the same snapshot as the sidebar. Actions run once per hook instance. */
export const SharedEntryContext = createContext<SharedEntry>({ unseen: 0 });

/**
 * The part of @shared's menu row that talks to the server, mounted only while
 * the account menu is open or you are on @shared, the two places that show the
 * list: no other screen asks for it. Only for a signed-in person — `WhatsNewHost`'s reason: the homepage's visitor makes no
 * request to the control plane, and a hook cannot be skipped conditionally.
 * It draws nothing and reports the row's dot upward.
 */
export function SharedInboxHost({ onEntry }: { onEntry: Dispatch<SetStateAction<SharedEntry>> }) {
  const { personal, items, listed, failed, retry } = useSharedWithMe();
  const { seenAt, markSeen } = useSharedMarker(personal);
  const unseen = unseenCount(listed, seenAt);
  useEffect(() => {
    onEntry({ unseen, items, seenAt, markSeen, onRetry: failed ? retry : undefined });
  }, [unseen, items, seenAt, markSeen, failed, retry, onEntry]);
  // Keep the menu dot when closed, but never mount a new page with old rows or mark them seen.
  useEffect(() => () => onEntry(({ unseen }) => ({ unseen })), [onEntry]);
  return null;
}
