import { useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Glass } from "../../design/components/Glass";
import { Icon, type IconName } from "../../design/components/Icon";
import { Menu } from "../../design/components/Menu";
import { useMenuAnchor } from "../../design/components/menuAnchor";
import type { Anchor } from "../../design/components/popoverPlacement";
import { Text } from "../../design/components/Text";
import { fonts, layout, radii, space } from "../../design/tokens";
import { useColors, useTheme, useThemedStyles, type Colors } from "../../design/theme";
import type { MenuItem } from "../files/menuItem";
import { barGapFor } from "./barRoom";
import { TapShield } from "./TapShield";

export type PhoneTab = "notes" | "mail" | "tex" | "you";

const TABS: readonly { id: PhoneTab; label: string; icon: IconName }[] = [
  { id: "notes", label: "Notes", icon: "file" },
  { id: "mail", label: "Mail", icon: "mail" },
  { id: "tex", label: "Tex", icon: "sparkle" },
  { id: "you", label: "You", icon: "person" },
];

/** What a press of the New key is called and does, and what holding it offers. */
export interface NewKey {
  label: string;
  onPress: () => void;
  onIntent?: () => void;
  /** Held, the key offers these; absent, a hold is a press. */
  more?: { items: MenuItem<string>[]; onSelect: (id: string) => void };
}

/**
 * The phone's bar: Notes, Mail, Tex and You in one piece of glass, and one round New key of the same glass beside it
 * (the four-tab mock Dev2 approved on 2026-12-24). The tab you are on is darker, never filled. It floats over the four
 * lists only; an open note, a chat and Settings have nothing at their foot.
 */
export function PhoneTabBar({ tab, onTab, tabs = TABS.map((each) => each.id), waiting = {}, newKey }: { tab: PhoneTab; onTab: (tab: PhoneTab) => void; tabs?: readonly PhoneTab[]; /** How many wait on the reader behind a tab. */ waiting?: Partial<Record<PhoneTab, number>>; newKey: NewKey | null }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const { shadows } = useTheme();
  const insets = useSafeAreaInsets();
  const trigger = useMenuAnchor();
  const [at, setAt] = useState<Anchor | null>(null);
  // A hold ends in a lift, and the browser calls that lift a press as well.
  const held = useRef(false);
  return (
    <View style={[styles.bar, { bottom: barGapFor(insets.bottom) }]} pointerEvents="box-none" testID="phone-tab-bar">
      <View style={styles.tabs} role="tablist" aria-label="Notes, mail, Tex and you">
        <Glass radius={layout.phoneTabBar / 2} deep shadow={shadows.glassBar} />
        {TABS.filter((each) => tabs.includes(each.id)).map((each) => {
          const on = each.id === tab;
          const count = waiting[each.id] ?? 0;
          return (
            <Pressable
              key={each.id}
              onPress={() => onTab(each.id)}
              role="tab"
              aria-selected={on}
              accessibilityLabel={count === 0 ? each.label : `${each.label}, ${count} waiting on you`}
              style={styles.tab}
              testID={`phone-tab-${each.id}`}
            >
              {({ pressed }) => (
                <>
                  <View style={pressed && styles.tabPressed}>
                    <Icon name={each.icon} size={24} color={on ? colors.text : colors.muted} bold={on} />
                  </View>
                  <Text style={[styles.word, on && styles.wordOn]}>{each.label}</Text>
                  {count === 0 ? null : (
                    <View style={styles.count}>
                      <Text style={styles.countWords}>{count > 99 ? "99+" : count}</Text>
                    </View>
                  )}
                </>
              )}
            </Pressable>
          );
        })}
      </View>
      {newKey === null ? null : (
        <View ref={trigger.ref} collapsable={false}>
          <Pressable
            onPressIn={() => {
              held.current = false;
              newKey.onIntent?.();
            }}
            onPress={() => {
              if (!held.current) newKey.onPress();
            }}
            onPressOut={() => {
              // Once that press has been and gone.
              setTimeout(() => (held.current = false), LIFT_MS);
            }}
            delayLongPress={HOLD_MS}
            onLongPress={
              newKey.more === undefined
                ? undefined
                : () => {
                    held.current = true;
                    trigger.measure(setAt);
                  }
            }
            accessibilityRole="button"
            accessibilityLabel={newKey.label}
            accessibilityHint={newKey.more === undefined ? undefined : "Hold for more to make"}
            style={({ pressed }) => [styles.new, pressed && styles.newPressed]}
            testID="phone-new"
          >
            <Glass radius={layout.phoneNewKey / 2} deep shadow={shadows.glassBar} />
            <Icon name="plus" size={24} color={colors.text} />
          </Pressable>
        </View>
      )}
      <TapShield up={at !== null} />
      {at === null || newKey?.more === undefined ? null : (
        <Menu
          items={newKey.more.items}
          anchor={at}
          onSelect={(id: string) => {
            setAt(null);
            newKey.more?.onSelect(id);
          }}
          // The lift that ends the hold lands on the menu's own ground; it is not a press beside the menu.
          onDismiss={() => {
            if (!held.current) setAt(null);
          }}
        />
      )}
    </View>
  );
}

/** How long after a finger lifts a browser may still send the press it makes of it. */
const LIFT_MS = 350;
/** How long the New key is held before it offers the rest. */
const HOLD_MS = 420;
/** The count, and the ring of the bar's own paper round it. */
const COUNT = 16;
const RING = 2;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    bar: { position: "absolute", left: space.x4, right: space.x4, flexDirection: "row", alignItems: "center", gap: space.x2 },
    tabs: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", height: layout.phoneTabBar, paddingHorizontal: space.x1, borderRadius: radii.pill },
    tab: { flex: 1, minWidth: 0, height: layout.phoneTabKeyHeight, borderRadius: radii.pill, alignItems: "center", justifyContent: "center", gap: 3 },
    tabPressed: { transform: [{ scale: 0.86 }] },
    word: { fontFamily: fonts.body, fontSize: layout.phoneTabWord, lineHeight: 13, letterSpacing: 0.1, fontWeight: "500", color: colors.muted },
    wordOn: { fontWeight: "600", color: colors.text },
    // From the middle of the tab, so it sits on the drawing's shoulder at any width.
    count: { position: "absolute", top: 0, left: "50%", marginLeft: 7, minWidth: COUNT + RING * 2, height: COUNT + RING * 2, paddingHorizontal: space.x1, borderRadius: radii.pill, borderWidth: RING, borderColor: colors.glassSolid, backgroundColor: colors.text, alignItems: "center", justifyContent: "center" },
    countWords: { fontFamily: fonts.body, fontSize: layout.phoneTabWord, lineHeight: COUNT, fontWeight: "600", color: colors.ground },
    new: { width: layout.phoneNewKey, height: layout.phoneNewKey, borderRadius: radii.pill, alignItems: "center", justifyContent: "center" },
    newPressed: { transform: [{ scale: 0.94 }] },
  });
