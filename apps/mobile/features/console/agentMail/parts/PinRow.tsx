/**
 * The top of the list: Tex, Asks, then the chats the reader pinned, four across and all the same kind of thing. The
 * first line always stays (`PinRow`); the lines after it are the list's own first rows and scroll away with it
 * (`MorePins`), so many pins never crowd the list out.
 */

import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { PressRow } from "../../../design/components/PressRow";
import { SketchBox } from "../../../design/components/sketch/SketchBox";
import { Text } from "../../../design/components/Text";
import { useThemedStyles, useColors, type Colors } from "../../../design/theme";
import { leading, pointerType, radii, space } from "../../../design/tokens";
import { useBotCards } from "../data/names";
import { rowSays } from "../data/rowSays";
import type { ChatRow, PeopleMap } from "../data/types";
import { Named } from "./Bits";
import { ChatActs, type Holds } from "./ChatActs";
import { ChatFace, TexFace } from "./Faces";
import { asksWords, texWords } from "./FaceStrip";
import { useMailLook } from "./look";
import type { TexTile } from "./MailList";

const ACROSS = 4;

/** The pins on the first line, after Tex and Asks, and those after it. */
export function pinLines<T>(pins: readonly T[], tex: boolean): { first: T[]; more: T[] } {
  const room = ACROSS - (tex ? 2 : 1);
  return { first: pins.slice(0, room), more: pins.slice(room) };
}

export interface PinsProps {
  pins: readonly ChatRow[];
  people: PeopleMap;
  /** The chat on screen, or null. */
  open: string | null;
  onChat: (row: ChatRow) => void;
  onExpect: (row: ChatRow) => void;
  onUnpin: (row: ChatRow) => void;
}

export function PinRow({ tex, texOpen, onTex, asks, asksOpen, onAsks, ...pins }: PinsProps & { tex: TexTile | null; texOpen: boolean; onTex: () => void; asks: number | null; asksOpen: boolean; onAsks: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const face = useFace();
  return (
    <View style={[styles.grid, styles.top]} testID="agent-mail-pins">
      {tex === null ? null : (
        <Tile label={texWords(tex)} words="Tex" waits={tex.waiting} on={texOpen} onPress={onTex} testID="agent-mail-tex">
          <TexFace size={face} />
        </Tile>
      )}
      <Tile label={asksWords(asks)} words="Asks" on={asksOpen} onPress={onAsks} testID="agent-mail-asks">
        <View style={[styles.count, { width: face, height: face }]}>
          <Text style={styles.number}>{asks === null ? "" : asks > 99 ? "99+" : asks}</Text>
        </View>
      </Tile>
      {pinLines(pins.pins, tex !== null).first.map((row) => <Pin key={row.chat} row={row} {...pins} />)}
    </View>
  );
}

export function MorePins({ tex, ...pins }: PinsProps & { tex: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const { more } = pinLines(pins.pins, tex);
  return more.length === 0 ? null : <View style={styles.grid}>{more.map((row) => <Pin key={row.chat} row={row} {...pins} />)}</View>;
}

function Pin({ row, people, open, onChat, onExpect, onUnpin }: Omit<PinsProps, "pins"> & { row: ChatRow }) {
  useBotCards();
  const colors = useColors();
  const look = useMailLook();
  const face = useFace();
  const on = open === row.chat;
  const says = rowSays(row, people, true);
  return (
    <View style={PLACE}>
      <ChatActs chat={row.chat} name={says.name} pinned onPin={() => onUnpin(row)} dots={DOTS} dotsSize={20}>
        {(holds) => (
          <Tile inside label={`${says.label}. Pinned`} words={says.name} unread={says.unread} bold={row.unread} waits={says.waits !== null} on={on} holds={holds} onPress={() => onChat(row)} onIntent={() => onExpect(row)} testID={`agent-mail-chat-${row.chat}`}>
            <ChatFace parties={row.with} size={face} ground={on || holds.over ? colors.surface3 : look.compact ? colors.noteSheet : colors.surface} />
          </Tile>
        )}
      </ChatActs>
    </View>
  );
}

const useFace = () => (useMailLook().compact ? 32 : 24);

/** A face with a short name under it. `inside`: something else already holds its place in the line. */
function Tile({ label, words, unread = null, bold = false, waits = false, on, holds, onPress, onIntent, inside = false, children, testID }: { label: string; words: string; unread?: string | null; bold?: boolean; waits?: boolean; on: boolean; holds?: Holds; onPress: () => void; onIntent?: () => void; inside?: boolean; children: ReactNode; testID: string }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const { compact } = useMailLook();
  const size = compact ? pointerType.ui : pointerType.meta;
  const said = [styles.name, { fontSize: size, lineHeight: compact ? leading(size, 1.38) : leading(size, 1.33) }, bold || waits ? styles.bold : null];
  const tile = (
    <PressRow accessibilityLabel={label} onPress={onPress} onIntent={onIntent} onLongPress={holds?.onLongPress} delayLongPress={holds?.delayLongPress} selected={on} radius={radii.card} style={[styles.tile, compact && styles.tileTouch, holds?.over === true && styles.on]} hoverStyle={styles.on} selectedStyle={styles.on} testID={testID}>
      {children}
      <View style={styles.words}>
        <SketchBox look={waits ? "statusLine" : null} color={colors.warn} seed={`pin:${testID}`} style={styles.waits} testID={`${testID}-name`}>
          <Named words={words} more={null} style={said} />
        </SketchBox>
        {unread === null ? null : <Text style={[said, styles.unread]} testID="agent-mail-unread">{unread}</Text>}
      </View>
    </PressRow>
  );
  return inside ? tile : <View style={PLACE}>{tile}</View>;
}

/** A quarter of the line, with half of the gap on each side. */
const PLACE = { width: `${100 / ACROSS}%`, paddingHorizontal: space.x1 / 2 } as const;
const DOTS = { top: 2, right: 2 } as const;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    grid: { flexDirection: "row", flexWrap: "wrap", rowGap: space.x1, marginHorizontal: -space.x1 / 2, paddingBottom: space.x1 },
    top: { flexShrink: 0, marginHorizontal: 0, paddingHorizontal: space.x2 - space.x1 / 2 },
    tile: { alignItems: "center", gap: 2, paddingTop: 5, paddingBottom: space.x1, paddingHorizontal: space.x1, borderRadius: radii.card },
    tileTouch: { paddingTop: 6, paddingBottom: 6 },
    on: { backgroundColor: colors.surface3 },
    words: { flexDirection: "row", justifyContent: "center", gap: space.x1, maxWidth: "100%" },
    waits: { flexShrink: 1, minWidth: 0 },
    name: { color: colors.text },
    bold: { fontWeight: "600" },
    unread: { flexShrink: 0, fontWeight: "600", fontVariant: ["tabular-nums"] },
    count: { alignItems: "center", justifyContent: "center", borderRadius: radii.pill, borderWidth: 1.5, borderColor: colors.text },
    number: { fontSize: pointerType.meta, lineHeight: 15, fontWeight: "600", color: colors.text, fontVariant: ["tabular-nums"] },
  });
