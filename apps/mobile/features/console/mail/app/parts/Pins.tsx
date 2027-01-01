/**
 * The chats the reader pinned, in the column dragged down to faces. In the list they are rows like any other, under
 * their own heading (Dev, 2026-12-24; `ChatLine` in `MailList.tsx`).
 */

import { useColors } from "../../../../design/theme";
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
  /** Pinned, or unpinned where it was. */
  onPin: (row: ChatRow, byKey: boolean) => void;
}

/** Where a chat out of the plain list is, for a screen reader. */
export const placeWords = (row: ChatRow) => (row.filed === undefined ? "Pinned" : `In ${row.filed}`);

/** The pins and sections in the column of faces alone: its first faces, named on hover, pinned and unpinned with P. */
export function FacePinned({ pins, people, open, onChat, onPin }: PinsProps) {
  useBotCards();
  useBotStates();
  const colors = useColors();
  return pins.map((row) => {
    const says = rowSays(row, people, true);
    const on = open === row.chat;
    return (
      <ChatActs key={row.chat} chat={row.chat} name={says.name} pinned={row.filed === undefined} onPin={(byKey) => onPin(row, byKey)} dots={null}>
        {() => (
          <FaceTile label={`${says.label}. ${placeWords(row)}`} on={on} mark={says.mark} onPress={() => onChat(row)} testID={`agent-mail-chat-${row.chat}`}>
            <ChatFace parties={row.with} size={40} ground={on ? colors.rowSelected : colors.chromeSurface} />
          </FaceTile>
        )}
      </ChatActs>
    );
  });
}
