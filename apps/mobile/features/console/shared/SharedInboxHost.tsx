import { useEffect } from "react";

import { unseenCount, type SharedItem } from "./sharedInbox";
import { useSharedSeenAt, useSharedWithMe } from "./useSharedWithMe";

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
}

/**
 * The part of @shared's menu row that talks to the server, mounted only while
 * the account menu is open or you are on @shared, the two places that show the
 * list: no other screen asks for it. Only for a signed-in person — `WhatsNewHost`'s reason: the homepage's visitor makes no
 * request to the control plane, and a hook cannot be skipped conditionally.
 * It draws nothing and reports the row's dot upward.
 */
export function SharedInboxHost({ onEntry }: { onEntry: (entry: SharedEntry) => void }) {
  const { items, listed } = useSharedWithMe();
  const seenAt = useSharedSeenAt();
  const unseen = unseenCount(listed, seenAt);
  useEffect(() => {
    onEntry({ unseen, items, seenAt });
  }, [unseen, items, seenAt, onEntry]);
  return null;
}
