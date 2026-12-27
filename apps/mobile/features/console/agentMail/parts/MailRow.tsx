/** One row of the middle column: a chat's thread, or an ask. The whole row is the press; it holds no other control. */

import { useRef, useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Icon } from "../../../design/components/Icon";
import { PressRow } from "../../../design/components/PressRow";
import { Text } from "../../../design/components/Text";
import { radii, space } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { Waiting } from "./Bits";
import { useHoverTitle } from "../../../design/useHoverTitle";
import { useMailLook } from "./look";

export interface MailRowProps {
  title: string;
  line: string;
  /** The line is drawn with the waiting mark. */
  waiting?: boolean;
  /** How many lines `line` may take. */
  lines?: number;
  /** One more line of plain grey words under it. */
  note?: string | null;
  /** What follows it after a colon, in the colour of the words people read first. */
  why?: string | null;
  /** A quiet bell before the time. */
  muted?: boolean;
  time: string;
  on: boolean;
  quiet?: boolean;
  /** Whether everything in it is read: its title is bold until it is, as a chat's name is. An ask says neither. */
  read?: boolean;
  face?: ReactNode;
  /** What a screen reader says for the whole row. */
  label: string;
  onPress: () => void;
  /** It is about to be pressed: a pointer rests on it (`PressRow`). */
  onIntent?: () => void;
  /** Beside an open thread the rows are drawn tighter. */
  narrow: boolean;
  /** Room kept at the right for a key laid over the row. */
  room?: number;
  testID: string;
}

export function MailRow({ title, line, waiting = false, lines = 1, note = null, why = null, muted = false, time, on, quiet = false, read, face, label, onPress, onIntent, narrow, room = 0, testID }: MailRowProps) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const look = useMailLook();
  const words = useRef<View>(null);
  const [cut, setCut] = useState(false);
  // A subject cut short says itself in full where the pointer rests. Measured then, as the keys beside it have just come.
  useHoverTitle(words, cut ? title : null);
  const measure = () => {
    const drawn = (words.current as unknown as Partial<HTMLElement> | null)?.firstElementChild;
    if (drawn != null) setCut(drawn.scrollWidth > drawn.clientWidth);
  };
  // A chat's threads are the closer rows; an ask has its face and more to say.
  const close = read !== undefined;
  const size = narrow || close ? look.row : look.body;
  const sub = narrow || close ? look.sub : look.compact ? look.sub + 1 : look.row;
  const tall = close ? (look.compact ? 22 : 20) : 23;
  const quietLine = [styles.muted, { fontSize: sub, lineHeight: close ? tall - 2 : 21 }];
  return (
    <PressRow accessibilityLabel={label} onPress={onPress} onIntent={onIntent} selected={on} radius={close ? radii.card : radii.tile} style={[styles.row, narrow && styles.narrow, close && styles.close, close && narrow && styles.closeNarrow, close && look.compact && styles.closeTouch]} hoverStyle={styles.on} selectedStyle={styles.on} testID={testID}>
      {face === undefined ? null : <View style={styles.face}>{face}</View>}
      <View ref={words} style={styles.words} onPointerEnter={measure} onPointerMove={measure}>
        <Text numberOfLines={1} style={[quiet ? styles.quiet : styles.title, read !== undefined && (read ? styles.read : styles.unread), { fontSize: size, lineHeight: tall }]}>{title}</Text>
        {waiting ? <Waiting words={line} size={sub} /> : <Text numberOfLines={lines} style={quietLine}>{line}</Text>}
        {note === null ? null : <Text numberOfLines={2} style={quietLine}>{note}{why === null ? null : <>: <Text style={[quietLine, styles.why]}>{why}</Text></>}</Text>}
      </View>
      {muted ? <View style={styles.bell}><Icon name="bellOff" size={16} color={colors.muted} /></View> : null}
      <Text style={[styles.muted, styles.time, { fontSize: look.meta, lineHeight: tall, marginRight: room }]}>{time}</Text>
    </PressRow>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    row: { flexDirection: "row", gap: space.x3, marginHorizontal: -space.x4, marginBottom: space.x1, paddingTop: space.x3, paddingBottom: 14, paddingHorizontal: space.x4, borderRadius: radii.tile },
    narrow: { marginHorizontal: 0, paddingTop: 10, paddingBottom: 13, paddingHorizontal: space.x3 },
    close: { gap: space.x2, marginHorizontal: -space.x2, marginBottom: 0, paddingTop: space.x2, paddingBottom: space.x2, paddingHorizontal: space.x2, borderRadius: radii.card },
    closeNarrow: { marginHorizontal: 0 },
    closeTouch: { paddingTop: 10, paddingBottom: 10 },
    on: { backgroundColor: colors.surface3 },
    face: { marginTop: 3 },
    words: { flex: 1, minWidth: 0 },
    title: { color: colors.text, fontWeight: "600" },
    quiet: { color: colors.text2 },
    read: { fontWeight: "400" },
    unread: { color: colors.text, fontWeight: "600" },
    why: { color: colors.text },
    muted: { color: colors.muted },
    bell: { marginTop: 3 },
    time: { flexShrink: 0 },
  });
