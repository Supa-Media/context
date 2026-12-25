import { useEffect, useRef, useState, type ComponentProps } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "../../design/components/Icon";
import { Text } from "../../design/components/Text";
import { gradient } from "../../design/css";
import { useKeyboardRoom } from "../../design/keyboardRoom";
import { fonts, layout, radii, space, touchType, tracking } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import { TexChatTab } from "../../tex/chat/TexChatTabEntry";
import { barGapFor } from "./barRoom";
import { PhoneKey } from "./PhoneKeys";

/** Things to ask with nothing typed yet. */
const ASKS = ["What is waiting on me?", "Catch me up on today", "What is on my calendar?"] as const;

/** "Ada", from "Ada Obi" or "@ada". */
export function firstName(name: string): string {
  const first = name.replace(/^@/, "").trim().split(/\s+/)[0] ?? "";
  return first === "" ? "" : `${first[0]!.toUpperCase()}${first.slice(1)}`;
}

/**
 * Tex as one of the phone's four tabs. It is the person's one chat with Tex, the same as their texts: it opens on the
 * talk going on now or on a greeting, the New key begins again, and the clock key shows everything said before.
 */
export function PhoneTex({ tex, open, name, talk }: { tex: Omit<ComponentProps<typeof TexChatTab>, "active" | "aboveBox" | "placeholder" | "empty">; open: boolean; name: string; /** How many times New has been pressed here. */ talk: number }) {
  const styles = useThemedStyles(makeStyles);
  const { ground } = useColors();
  const insets = useSafeAreaInsets();
  const root = useRef<View>(null);
  const keyboard = useKeyboardRoom(root);
  const [whole, setWhole] = useState(false);
  useEffect(() => setWhole(false), [talk]);
  const top = insets.top + layout.phoneTopBar;
  const bar = barGapFor(insets.bottom) + layout.phoneTabBar + OVER_BAR;
  const hello = firstName(name);
  return (
    <View ref={root} style={[styles.root, { paddingBottom: Math.max(bar, keyboard + space.x2) }]} testID="phone-tex">
      <TexChatTab
        {...tex}
        page
        active={open}
        headRoom={top}
        talk={{ begun: talk, whole }}
        placeholder="Ask Tex anything"
        empty={
          <View style={styles.empty} testID="phone-tex-hello">
            <Icon name="sparkle" size={30} />
            <Text style={styles.hello} accessibilityRole="header">
              {hello === "" ? "How can I help?" : `How can I help, ${hello}?`}
            </Text>
          </View>
        }
        aboveBox={(send, nothingSaid) =>
          !nothingSaid ? null : (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={styles.asks} contentContainerStyle={styles.asksIn} testID="phone-tex-asks">
              {ASKS.map((ask) => (
                <Pressable key={ask} onPress={() => send(ask)} accessibilityRole="button" style={({ pressed }) => [styles.ask, pressed && styles.pressed]}>
                  <Text style={styles.askWords}>{ask}</Text>
                </Pressable>
              ))}
            </ScrollView>
          )
        }
      />
      {/* The words pass under the keys and fade there, as they do over the bar. */}
      <View aria-hidden pointerEvents="none" style={[styles.head, { height: top + space.x2 }, gradient(`linear-gradient(to bottom, ${ground} ${top - space.x1}px, ${ground}00 ${top + space.x2}px)`)]} />
      <View style={[styles.keys, { top: insets.top }]} pointerEvents="box-none">
        <PhoneKey icon="clock" label={whole ? "Back to this chat" : "Earlier messages"} onPress={() => setWhole((was) => !was)} testID="phone-tex-earlier" />
      </View>
    </View>
  );
}

/** Between the message box and the bar under it. */
const OVER_BAR = 10;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.ground },
    head: { position: "absolute", top: 0, left: 0, right: 0 },
    keys: { position: "absolute", left: 0, right: 0, height: layout.phoneTopBar, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", paddingHorizontal: space.x4 },
    empty: { alignItems: "center", gap: 14, paddingHorizontal: space.x8, paddingBottom: space.x8 + space.x2 },
    hello: { fontFamily: fonts.reading, fontSize: touchType.title, lineHeight: 34, fontWeight: "600", letterSpacing: tracking(touchType.title, -0.01), textAlign: "center", color: colors.text },
    asks: { flexGrow: 0, flexShrink: 0, marginBottom: 6 },
    asksIn: { gap: space.x2, paddingHorizontal: space.x4 },
    ask: { height: layout.minTouchTarget, justifyContent: "center", paddingHorizontal: space.x4, borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.lineStrong, backgroundColor: colors.surface },
    pressed: { backgroundColor: colors.chipFill },
    askWords: { fontFamily: fonts.body, fontSize: layout.phoneChip, color: colors.text },
  });
