/**
 * The chats the reader pinned, beside Tex and Asks and the same kind of thing: a face over a short name, four across.
 * The first line always stays (`FirstPins`, in the list's `PinRow`); the lines after it are the list's own first rows
 * and scroll away with it (`MorePins`), so many pins never crowd the list out.
 */

import { useRef } from "react";
import { View } from "react-native";
import { space } from "../../../design/tokens";
import { useColors } from "../../../design/theme";
import { useHoverTitle } from "../../../design/useHoverTitle";
import { useBotStates } from "../data/botState";
import { useBotCards } from "../data/names";
import { rowSays } from "../data/rowSays";
import type { ChatRow, PeopleMap } from "../data/types";
import { ChatActs } from "./ChatActs";
import { ChatFace } from "./Faces";
import { FaceTile, PinRow, PinTile, PLACE } from "./FaceStrip";
import { useMailLook } from "./look";

const ACROSS = 4;

/** The pins on the first line, after Tex and Asks, and the lines of four after it. */
export function pinLines<T>(pins: readonly T[], tex: boolean): { first: T[]; more: T[][] } {
  const room = ACROSS - (tex ? 2 : 1);
  const rest = pins.slice(room);
  return { first: pins.slice(0, room), more: Array.from({ length: Math.ceil(rest.length / ACROSS) }, (_, at) => rest.slice(at * ACROSS, (at + 1) * ACROSS)) };
}

export interface PinsProps {
  pins: readonly ChatRow[];
  /** Whether Tex is on the first line. */
  tex: boolean;
  people: PeopleMap;
  /** The chat on screen, or null. */
  open: string | null;
  onChat: (row: ChatRow) => void;
  onExpect: (row: ChatRow) => void;
  onUnpin: (row: ChatRow, byKey: boolean) => void;
}

export function FirstPins({ pins, tex, ...rest }: PinsProps) {
  const { first } = pinLines(pins, tex);
  return <Line pins={first} room={ACROSS - (tex ? 2 : 1)} {...rest} />;
}

export function MorePins({ pins, tex, ...rest }: PinsProps) {
  return pinLines(pins, tex).more.map((line) => <PinRow key={line[0]!.chat} inside><Line pins={line} room={ACROSS} {...rest} /></PinRow>);
}

/** Some pins, and the empty places after them, so every line's faces stand under each other. */
function Line({ pins, room, ...rest }: Omit<PinsProps, "tex"> & { room: number }) {
  return (
    <>
      {pins.map((row) => <Pin key={row.chat} row={row} {...rest} />)}
      {Array.from({ length: room - pins.length }, (_, at) => <View key={at} style={PLACE} />)}
    </>
  );
}

function Pin({ row, people, open, onChat, onExpect, onUnpin }: Omit<PinsProps, "pins" | "tex"> & { row: ChatRow }) {
  useBotCards();
  useBotStates();
  const colors = useColors();
  const look = useMailLook();
  const on = open === row.chat;
  const says = rowSays(row, people, true);
  const box = useRef<View>(null);
  useHoverTitle(box, says.trouble === null ? null : `${says.name}. ${says.trouble}`);
  return (
    <ChatActs chat={row.chat} name={says.name} pinned onPin={(byKey) => onUnpin(row, byKey)} dots={DOTS} style={PLACE}>
      {(holds) => (
        <View ref={box}>
          <PinTile inside label={`${says.label}. Pinned`} words={says.name} unread={says.unread} bold={row.unread} waits={says.waits !== null} on={on} holds={holds} onPress={() => onChat(row)} onIntent={() => onExpect(row)} testID={`agent-mail-chat-${row.chat}`}>
            <ChatFace parties={row.with} size={look.face} ground={on || holds.over ? colors.rowSelected : look.compact ? colors.noteSheet : colors.chromeSurface} />
          </PinTile>
        </View>
      )}
    </ChatActs>
  );
}

/** The pins in the column of faces alone: its first faces, named on hover, unpinned with P. */
export function FacePinned({ pins, people, open, onChat, onUnpin }: Omit<PinsProps, "tex" | "onExpect">) {
  useBotCards();
  useBotStates();
  const colors = useColors();
  return pins.map((row) => {
    const says = rowSays(row, people, true);
    const on = open === row.chat;
    return (
      <ChatActs key={row.chat} chat={row.chat} name={says.name} pinned onPin={(byKey) => onUnpin(row, byKey)} dots={null}>
        {() => (
          <FaceTile label={`${says.label}. Pinned`} on={on} waits={says.waits !== null} onPress={() => onChat(row)} testID={`agent-mail-chat-${row.chat}`}>
            <ChatFace parties={row.with} size={40} ground={on ? colors.rowSelected : colors.chromeSurface} />
          </FaceTile>
        )}
      </ChatActs>
    );
  });
}

const DOTS = { top: space.x1 / 2, right: space.x1 / 2, size: 20 } as const;
