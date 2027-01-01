/** The Mail page's conversations and how many are new, for the page and the rail's dot alike. */

import { useMemo } from "react";
import { areasFolderNow } from "../../files/jobIcons/jobFoldersNow";
import { conversationsOf, freshCount, type Conversation, type Seen } from "./model";
import { gatherMailboxes } from "./mailboxes";
import { usePositionNamesVersion } from "./positionNames";
import type { MailRoute } from "./MailRouteContext";
import { useMailNotes, useMailSeen, type MailLoad, type MailState } from "./useMailNotes";

export function useConversations(route: MailRoute | undefined, load?: MailLoad): {
  state: MailState;
  conversations: readonly Conversation[];
  fresh: number;
  refresh: () => void;
  markSeen: (path: string, at: string) => void;
  /** The reader's last look at each note (`model.ts` `Seen`). */
  seen: Seen;
} {
  const workspaceId = route?.workspaceId ?? null;
  const { state, refresh } = useMailNotes(workspaceId, route !== undefined, load);
  const { seen, markSeen } = useMailSeen(workspaceId);
  const me = route?.me;
  // Seat names arrive with the chart (`positionNames.ts`): the titles are words made from them, so made again then.
  const seats = usePositionNamesVersion();
  // One conversation per group of mailboxes, whichever of their notes each line is in (`mailboxes.ts`).
  const conversations = useMemo(() => (state.status === "ready" ? gatherMailboxes(conversationsOf(state.notes, areasFolderNow(), me, seen), me) : []), [state, me, seen, seats]);
  return { state, conversations, fresh: freshCount(conversations), refresh, markSeen, seen };
}
