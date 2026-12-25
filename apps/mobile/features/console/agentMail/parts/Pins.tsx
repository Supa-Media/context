/**
 * The chats the reader pinned, in the column dragged down to faces. In the list they are rows like any other, under
 * their own heading (Dev, 2026-12-24; `ChatLine` in `MailList.tsx`).
 */

import { useColors } from "../../../design/theme";
import { useBotStates } from "../data/botState";
import { useBotCards } from "../data/names";
import { rowSays } from "../data/rowSays";
import type { ChatRow, PeopleMap } from "../data/types";
import { ChatActs } from "./ChatActs";
import { ChatFace } from "./Faces";
import { FaceTile } from "./FaceStrip";

export interface PinsProps {
  pins: readonly ChatRow[];
  people: PeopleMap;
  /** The chat on screen, or null. */
  open: string | null;
  onChat: (row: ChatRow) => void;
  onUnpin: (row: ChatRow, byKey: boolean) => void;
}

/** The pins in the column of faces alone: its first faces, named on hover, unpinned with P. */
export function FacePinned({ pins, people, open, onChat, onUnpin }: PinsProps) {
  useBotCards();
  useBotStates();
  const colors = useColors();
  return pins.map((row) => {
    const says = rowSays(row, people, true);
    const on = open === row.chat;
    return (
      <ChatActs key={row.chat} chat={row.chat} name={says.name} pinned onPin={(byKey) => onUnpin(row, byKey)} dots={null}>
        {() => (
          <FaceTile label={`${says.label}. Pinned`} on={on} mark={says.mark} onPress={() => onChat(row)} testID={`agent-mail-chat-${row.chat}`}>
            <ChatFace parties={row.with} size={40} ground={on ? colors.rowSelected : colors.chromeSurface} />
          </FaceTile>
        )}
      </ChatActs>
    );
  });
}
