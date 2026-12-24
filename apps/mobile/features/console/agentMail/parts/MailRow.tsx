/** One row of the middle column: a chat's thread, or an ask. The whole row is the press; it holds no other control. */

import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { PressRow } from "../../../design/components/PressRow";
import { Text } from "../../../design/components/Text";
import { radii, space } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { Waiting } from "./Bits";
import { useMailLook } from "./look";

export interface MailRowProps {
  title: string;
  line: string;
  /** The line is drawn with the waiting mark. */
  waiting?: boolean;
  /** One more line of plain grey words under it. */
  note?: string | null;
  /** What follows it after a colon, in the colour of the words people read first. */
  why?: string | null;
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

export function MailRow({ title, line, waiting = false, note = null, why = null, time, on, quiet = false, read, face, label, onPress, onIntent, narrow, room = 0, testID }: MailRowProps) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const size = narrow ? look.row : look.body;
  const sub = narrow ? look.sub : look.compact ? look.sub + 1 : look.row;
  const quietLine = [styles.muted, { fontSize: sub, lineHeight: 21 }];
  return (
    <PressRow accessibilityLabel={label} onPress={onPress} onIntent={onIntent} selected={on} radius={radii.tile} style={[styles.row, narrow && styles.narrow]} hoverStyle={styles.on} selectedStyle={styles.on} testID={testID}>
      {face === undefined ? null : <View style={styles.face}>{face}</View>}
      <View style={styles.words}>
        <Text numberOfLines={1} style={[quiet ? styles.quiet : styles.title, read !== undefined && (read ? styles.read : styles.unread), { fontSize: size, lineHeight: 23 }]}>{title}</Text>
        {waiting ? <Waiting words={line} size={sub} /> : <Text numberOfLines={1} style={quietLine}>{line}</Text>}
        {note === null ? null : <Text numberOfLines={2} style={quietLine}>{note}{why === null ? null : <>: <Text style={[quietLine, styles.why]}>{why}</Text></>}</Text>}
      </View>
      <Text style={[styles.muted, styles.time, { fontSize: look.meta, marginRight: room }]}>{time}</Text>
    </PressRow>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    row: { flexDirection: "row", gap: space.x3, marginHorizontal: -space.x4, marginBottom: space.x1, paddingTop: space.x3, paddingBottom: 14, paddingHorizontal: space.x4, borderRadius: radii.tile },
    narrow: { marginHorizontal: 0, paddingTop: 10, paddingBottom: 13, paddingHorizontal: space.x3 },
    on: { backgroundColor: colors.surface3 },
    face: { marginTop: 3 },
    words: { flex: 1, minWidth: 0 },
    title: { color: colors.text, fontWeight: "600" },
    quiet: { color: colors.text2 },
    read: { fontWeight: "400" },
    unread: { color: colors.text, fontWeight: "600" },
    why: { color: colors.text },
    muted: { color: colors.muted },
    time: { lineHeight: 23 },
  });
