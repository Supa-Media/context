/** The small pieces the page's columns share. */

import { PhoneKey } from "../../../phoneShell/PhoneKeys";
import { usePhoneShell } from "../../../phoneShell/PhoneShellContext";
import { useRef, type ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import { BackButton } from "../../../../design/components/BackButton";
import { Button } from "../../../../design/components/Button";
import { CloseButton } from "../../../../design/components/CloseButton";
import { EmptyState } from "../../../../design/components/EmptyState";
import { Icon, type IconName } from "../../../../design/components/Icon";
import { PickedName } from "../../../../design/components/PickedName";
import { StatusIcon } from "../../../../design/components/StatusWords";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { layout, space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { useHoverTitle } from "../../../../design/useHoverTitle";
import { useMailLook } from "./look";

/** A square icon key in a bar. */
export function Key({ icon, label, expanded, onPress, testID }: { icon: IconName; label: string; /** It shows something, and whether that is showing. */ expanded?: boolean; onPress: () => void; testID?: string }) {
  const look = useMailLook();
  return (
    <Button
      kind="icon"
      size={look.compact ? "lg" : "sm"}
      label={label}
      expanded={expanded}
      onPress={onPress}
      style={{ width: look.key, height: look.key, alignSelf: "center" }}
      icon={({ color }) => <Icon name={icon} size={look.icon} color={color} />}
      testID={testID}
    />
  );
}

/** The app's one Back, as the chevron alone: a bar here has a face and a name straight after it. */
export function BackKey({ to, onPress, testID }: { to: string; onPress: () => void; testID?: string }) {
  const touch = useMailLook().compact;
  // In the phone's tabs, the round key every page opened from a list has.
  if (usePhoneShell() !== null && touch) return <PhoneKey icon="chevronLeft" label={`Back to ${to}`} onPress={onPress} testID={testID} />;
  return <BackButton bare to={to} onPress={onPress} touch={touch} testID={testID} />;
}

/** The app's one Close, at the size this window needs. */
export function CloseKey({ label, onPress, testID }: { label: string; onPress: () => void; testID?: string }) {
  return <CloseButton label={label} onPress={onPress} touch={useMailLook().compact} testID={testID} />;
}

/** Says an open topic is muted: a quiet bell, named under a pointer. */
export function MutedMark({ size, color, style }: { size: number; color: string; style?: StyleProp<ViewStyle> }) {
  const box = useRef<View>(null);
  useHoverTitle(box, "Muted");
  return <View ref={box} role="img" aria-label="Muted" style={style}><Icon name="bellOff" size={size} color={color} /></View>;
}

export function Bar({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  const look = useMailLook();
  // In the phone's tabs a page's keys sit where every other page's do.
  const shell = usePhoneShell() !== null && look.compact;
  return <View style={[bits.bar, look.compact ? bits.barTouch : null, shell ? bits.barShell : null, style]}>{children}</View>;
}

/** Words that are waiting on somebody: the clock every waiting status has, then the words at the size around them. `more` is never cut short. */
export function Waiting({ words, more = null, size, bold = false, open = false, read = false, whole = false, style }: { words: string; more?: string | null; size: number; bold?: boolean; /** The one that is open: the highlighter is behind the name, not the clock. */ open?: boolean; /** Nothing new in it: the name is as quiet as the read ones beside it. */ read?: boolean; whole?: boolean; style?: ViewStyle }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={[bits.waiting, style]}>
      <StatusIcon tone="waiting" />
      <PickedName on={open} seed={`waiting:${words}`} whole={whole}>
        <Named words={words} more={more} style={[read ? styles.read : styles.ink, { fontSize: size, lineHeight: Math.round(size * 1.45) }, bold && bits.bold]} rest={bits.onLine} />
      </PickedName>
    </View>
  );
}

/** A chat's name on one line: a long one is cut before its "+9", which stays. */
export function Named({ words, more, style, rest }: { words: string; more: string | null; style: StyleProp<TextStyle>; rest?: StyleProp<ViewStyle> }) {
  return (
    <View style={[bits.named, rest]}>
      <Text numberOfLines={1} style={[style, bits.shrink]}>{words}</Text>
      {more === null ? null : <Text style={[style, bits.more]}>{more}</Text>}
    </View>
  );
}

/** `inset`: over rows that carry their own side padding, so it lines up with what is in them. */
export function Head({ words, count, first = false, inset = 0, end = null, quiet = false }: { words: string; /** How many are under it, said after it in grey. */ count?: number; first?: boolean; inset?: number; end?: ReactNode; /** Over the chat list: smaller and greyer, so the chats lead (Dev, 2026-12-24). */ quiet?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const head = (
    <Text role="heading" aria-level={2} numberOfLines={1} style={[styles.head, { fontSize: quiet ? look.seat : look.row, paddingHorizontal: inset }, quiet && [styles.muted, bits.quietHead], first && bits.firstHead]}>
      {words}{count === undefined ? null : <Text style={styles.count}>{`  ${count}`}</Text>}
    </Text>
  );
  return end === null ? head : <View>{head}<View style={[bits.headEnd, { right: inset }]}>{end}</View></View>;
}

/** A loading line's inset at a list's foot, so the kit's `Loading` lines up with the rows above it. */
export const listInset = { paddingHorizontal: space.x2 } as const;

/** A read that did not answer, and the way to ask again. */
export function DidNotLoad({ what, retry, place = "line" }: { what: string; retry: () => void; /** `pane` where nothing else is on the page: the kit's `EmptyState`, in the middle. */ place?: "pane" | "line" }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  if (place === "pane") {
    return (
      <View role="alert">
        <EmptyState headline={`${what} didn’t load`} action={{ label: "Try again", onPress: retry }} />
      </View>
    );
  }
  return (
    <View style={bits.failed} role="alert">
      <Text style={[styles.muted, { fontSize: look.sub }]}>{`${what} didn’t load.`}</Text>
      <TextLink label="Try again" onPress={retry} style={{ fontSize: look.sub }} />
    </View>
  );
}

const bits = StyleSheet.create({
  bar: { flexDirection: "row", alignItems: "center", height: 44, flexShrink: 0, paddingHorizontal: space.x2, gap: space.x1 },
  barTouch: { height: 48, paddingHorizontal: space.x1 },
  barShell: { height: layout.phoneTopBar, paddingHorizontal: space.x3 },
  waiting: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", maxWidth: "100%", flexShrink: 1 },
  /** The words, not the icon before them, are what a role beside this line sits level with. */
  onLine: { alignSelf: "baseline" },
  named: { flexDirection: "row", flexShrink: 1, minWidth: 0 },
  shrink: { flexShrink: 1 },
  more: { flexShrink: 0, marginLeft: 5 },
  bold: { fontWeight: "600" },
  quietHead: { marginTop: space.x4 },
  firstHead: { marginTop: 0 },
  // Laid over the heading's own line, so its coming and going moves no row.
  headEnd: { position: "absolute", bottom: space.x1, height: 18, justifyContent: "center" },
  failed: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.x3, paddingVertical: space.x2 },
});
const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    ink: { color: colors.text },
    read: { color: colors.text2 },
    muted: { color: colors.muted },
    count: { color: colors.muted, fontWeight: "400" },
    head: { color: colors.text, fontWeight: "600", lineHeight: 20, marginTop: space.x3, marginBottom: space.x1 },
  });
