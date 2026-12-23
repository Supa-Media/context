/** The small pieces the page's columns share. */

import type { ReactNode } from "react";
import { ActivityIndicator, StyleSheet, View, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import { Button } from "../../../design/components/Button";
import { Icon, type IconName } from "../../../design/components/Icon";
import { SketchBox } from "../../../design/components/sketch/SketchBox";
import { Text } from "../../../design/components/Text";
import { TextLink } from "../../../design/components/TextLink";
import { space } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { useMailLook } from "./look";

/** A square icon key in a bar. */
export function Key({ icon, label, onPress, testID }: { icon: IconName; label: string; onPress: () => void; testID?: string }) {
  const look = useMailLook();
  return (
    <Button
      kind="icon"
      size={look.compact ? "lg" : "sm"}
      label={label}
      onPress={onPress}
      style={{ width: look.key, height: look.key, alignSelf: "center" }}
      icon={({ color }) => <Icon name={icon} size={look.icon} color={color} />}
      testID={testID}
    />
  );
}

export function Bar({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  const look = useMailLook();
  return <View style={[bits.bar, look.compact ? bits.barTouch : null, style]}>{children}</View>;
}

/** Words with the waiting line drawn under them, at the size of the words around them. `more` is never cut short. */
export function Waiting({ words, more = null, size, bold = false, style }: { words: string; more?: string | null; size: number; bold?: boolean; style?: ViewStyle }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  return (
    <SketchBox look="statusLine" color={colors.warn} seed={`mail:${words}`} style={[bits.waiting, style]}>
      <Named words={words} more={more} style={[styles.ink, { fontSize: size, lineHeight: Math.round(size * 1.45) }, bold && bits.bold]} />
    </SketchBox>
  );
}

/** A chat's name on one line: a long one is cut before its "+9", which stays. */
export function Named({ words, more, style }: { words: string; more: string | null; style: StyleProp<TextStyle> }) {
  return (
    <View style={bits.named}>
      <Text numberOfLines={1} style={[style, bits.shrink]}>{words}</Text>
      {more === null ? null : <Text style={[style, bits.more]}>{more}</Text>}
    </View>
  );
}

/** `inset`: over rows that carry their own side padding, so it lines up with what is in them. */
export function Head({ words, first = false, inset = 0, end = null }: { words: string; first?: boolean; inset?: number; end?: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const head = (
    <Text role="heading" aria-level={2} style={[styles.head, { fontSize: look.meta, paddingHorizontal: inset }, first && bits.firstHead]}>
      {words}
    </Text>
  );
  return end === null ? head : <View>{head}<View style={[bits.headEnd, { right: inset }]}>{end}</View></View>;
}

/** A quiet live line, such as "Loading more". */
export function Working({ words, testID }: { words: string; testID?: string }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const colors = useColors();
  return (
    <View style={bits.working} role="status" testID={testID}>
      <ActivityIndicator size="small" color={colors.accent} />
      <Text style={[styles.muted, { fontSize: look.sub }]}>{words}</Text>
    </View>
  );
}

/** A read that did not answer, and the way to ask again. */
export function DidNotLoad({ what, retry }: { what: string; retry: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  return (
    <View style={bits.failed} role="alert">
      <Text style={[styles.muted, { fontSize: look.sub }]}>{`${what} didn’t load.`}</Text>
      <TextLink label="Try again" onPress={retry} style={{ fontSize: look.sub }} />
    </View>
  );
}

const bits = StyleSheet.create({
  bar: { flexDirection: "row", alignItems: "center", height: 48, flexShrink: 0, paddingHorizontal: space.x3, gap: space.x1 },
  barTouch: { height: 52, paddingLeft: space.x1, paddingRight: 6 },
  waiting: { alignSelf: "flex-start", maxWidth: "100%", flexShrink: 1 },
  named: { flexDirection: "row", flexShrink: 1, minWidth: 0 },
  shrink: { flexShrink: 1 },
  more: { flexShrink: 0, marginLeft: 5 },
  bold: { fontWeight: "600" },
  firstHead: { marginTop: 0 },
  // Laid over the heading's own line, so its coming and going moves no row.
  headEnd: { position: "absolute", bottom: space.x1, height: 18, justifyContent: "center" },
  working: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: space.x3, paddingHorizontal: 10 },
  failed: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.x3, paddingVertical: space.x2 },
});
const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    ink: { color: colors.text },
    muted: { color: colors.muted },
    head: { color: colors.muted, fontWeight: "600", lineHeight: 18, marginTop: space.x5, marginBottom: space.x1 },
  });
