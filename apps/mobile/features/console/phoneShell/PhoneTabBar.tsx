import { useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { floatingGapFor } from "../../app/frame";
import { Icon, type IconName } from "../../design/components/Icon";
import { Menu } from "../../design/components/Menu";
import { useMenuAnchor } from "../../design/components/menuAnchor";
import type { Anchor } from "../../design/components/popoverPlacement";
import { Text } from "../../design/components/Text";
import { fonts, layout, radii, space, touchType } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors, type Shadows } from "../../design/theme";
import type { MenuItem } from "../files/menuItem";
import { TapShield } from "./TapShield";

export type PhoneTab = "notes" | "mail" | "you";

const TABS: readonly { id: PhoneTab; label: string; icon: IconName }[] = [
  { id: "notes", label: "Notes", icon: "file" },
  { id: "mail", label: "Mail", icon: "mail" },
  { id: "you", label: "You", icon: "person" },
];

/** What holding the New key offers, and what a press of it is called. */
export interface NewKey {
  label: string;
  icon: IconName;
  onPress: () => void;
  onIntent?: () => void;
  /** Held, the key offers these; absent, a hold is a press. */
  more?: { items: MenuItem<string>[]; onSelect: (id: string) => void };
}

/**
 * The phone's bar: Notes, Mail and You, with one round New key beside them (the mock Dev2 approved on 2026-12-24, in
 * place of the bar of Search and New). It floats over the three lists only; an open note, a chat and Settings have
 * nothing at their foot.
 */
export function PhoneTabBar({ tab, onTab, tabs = TABS.map((each) => each.id), waiting = 0, newKey }: { tab: PhoneTab; onTab: (tab: PhoneTab) => void; tabs?: readonly PhoneTab[]; waiting?: number; newKey: NewKey | null }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const trigger = useMenuAnchor();
  const [at, setAt] = useState<Anchor | null>(null);
  // A hold ends in a lift, and the browser calls that lift a press as well.
  const held = useRef(false);
  return (
    <View style={[styles.bar, { bottom: floatingGapFor(insets.bottom) }]} pointerEvents="box-none" testID="phone-tab-bar">
      <View style={styles.tabs} role="tablist" aria-label="Notes, mail and you">
        {TABS.filter((each) => tabs.includes(each.id)).map((each) => {
          const on = each.id === tab;
          const count = each.id === "mail" ? waiting : 0;
          return (
            <Pressable
              key={each.id}
              onPress={() => onTab(each.id)}
              role="tab"
              aria-selected={on}
              accessibilityLabel={count === 0 ? each.label : `${each.label}, ${count} waiting on you`}
              style={({ pressed }) => [styles.tab, on && styles.tabOn, pressed && !on && styles.pressed]}
              testID={`phone-tab-${each.id}`}
            >
              <Icon name={each.icon} size={20} color={on ? undefined : colors.muted} />
              <Text style={[styles.word, on && styles.wordOn]}>{each.label}</Text>
              {count === 0 ? null : <Text style={styles.count}>{count > 99 ? "99+" : count}</Text>}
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
            <Icon name={newKey.icon} size={24} color={colors.primaryLabel} />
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

const makeStyles = (colors: Colors, shadows: Shadows) =>
  StyleSheet.create({
    // A little air at each end, and keys that give way, so the narrowest phone still holds all four.
    bar: { position: "absolute", left: 0, right: 0, flexDirection: "row", justifyContent: "center", gap: space.x3, paddingHorizontal: space.x3 },
    tabs: {
      flexDirection: "row",
      flexShrink: 1,
      alignItems: "center",
      gap: space.x1,
      height: layout.phoneTabBar,
      paddingHorizontal: space.x2,
      borderRadius: radii.pill,
      backgroundColor: colors.menuSurface,
      boxShadow: shadows.floating,
    },
    // A width and not a basis: a browser sizes the capsule from its keys' widths, and reads a basis as none.
    tab: { width: layout.phoneTabKeyWidth, flexShrink: 1, minWidth: layout.minTouchTarget, height: layout.phoneTabKeyHeight, borderRadius: radii.pill, alignItems: "center", justifyContent: "center" },
    tabOn: { backgroundColor: colors.chipFill },
    pressed: { opacity: 0.6 },
    word: { fontFamily: fonts.body, fontSize: touchType.meta, lineHeight: 16, fontWeight: "600", color: colors.muted },
    wordOn: { color: colors.text },
    count: { position: "absolute", top: space.x1, right: space.x4, fontFamily: fonts.body, fontSize: touchType.meta, lineHeight: 14, fontWeight: "600", color: colors.accent },
    new: {
      width: layout.phoneTabBar,
      height: layout.phoneTabBar,
      borderRadius: radii.pill,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.primaryFill,
      boxShadow: shadows.floating,
    },
    newPressed: { opacity: 0.85 },
  });
