/**
 * The top of the staff console: its name, the tabs, and the window.
 *
 * The tabs and the window picker used to be `Button`s, with the chosen one
 * drawn as the hero call to action — twice the padding of its siblings and a
 * drop shadow, so a selection read as a big black button, and on a phone the
 * two rows of them wrapped before any content. They are now what a selection
 * looks like elsewhere in the app: text tabs with the 2pt accent marker the
 * file tree and the settings list already use, and the shared view switch for the window.
 */

import { ViewSwitch } from "../design/components/ViewSwitch";
import { useRef } from "react";
import { StyleSheet, View, type ScrollView } from "react-native";
import { SideScroll, Text, leading, space, useThemedStyles } from "../design";
import { pointerType, touchType } from "../design/tokens";
import { useCompact } from "./AdminKit";
import { ADMIN_TABS, WINDOW_CHOICES, type AdminTab } from "./report";

/** Only these tabs are read over a window; the others are snapshots. */
export function isWindowed(tab: AdminTab): boolean {
  return tab === "growth" || tab === "activity" || tab === "usage" || tab === "aiCosts";
}

export function ConsoleHeader({
  tab,
  onTab,
  days,
  onDays,
  unsetCount,
}: {
  tab: AdminTab;
  onTab: (tab: AdminTab) => void;
  days: number;
  onDays: (days: number) => void;
  /**
   * Known credentials that are not set, shown on the Credentials tab from
   * every tab — a missing Stripe key is worth seeing from Growth.
   */
  unsetCount: number;
}) {
  const styles = useThemedStyles(makeStyles);
  const compact = useCompact();
  const windowed = isWindowed(tab);
  const row = useRef<ScrollView>(null);

  const tabs = (
    <ViewSwitch
      options={ADMIN_TABS.map((entry) => {
        const unset = entry.key === "credentials" && unsetCount > 0 ? unsetCount : null;
        return {
          value: entry.key,
          label: entry.label,
          count: unset,
          ...(unset === null ? {} : { accessibilityLabel: `${entry.label}, ${unset} not set` }),
        };
      })}
      value={tab}
      onChange={onTab}
      label="Staff console"
      wrap={!compact}
      style={styles.words}
      minOptionHeight={compact ? 44 : 36}
      labelSize={compact ? pointerType.lede : undefined}
      onChosenLayout={compact ? (x) => row.current?.scrollTo({ x: Math.max(0, x - space.x8), animated: false }) : undefined}
      optionTestID={(key) => `admin-tab-${key}`}
    />
  );

  return (
    <View>
      <View style={styles.top}>
        <View style={styles.titles}>
          <Text
            variant="paneTitle"
            role="heading"
            aria-level={1}
            style={compact ? styles.titleCompact : null}
          >
            Staff console
          </Text>
          <Text variant="paneSub" style={compact ? styles.subCompact : null}>
            Every context on the platform · days in UTC
          </Text>
        </View>
        {windowed && !compact ? <WindowPicker days={days} onDays={onDays} /> : null}
      </View>
      {compact ? (
        <SideScroll ref={row} style={styles.tabsCompact} contentContainerStyle={styles.tabsCompactContent}>
          {tabs}
        </SideScroll>
      ) : (
        <View style={styles.tabs}>{tabs}</View>
      )}
      {windowed && compact ? (
        <View style={styles.windowRow}>
          <WindowPicker days={days} onDays={onDays} />
        </View>
      ) : null}
    </View>
  );
}

/**
 * The window: the shared view switch, the chosen period underlined. Shared by Growth and Activity, and kept
 * by `Console` so crossing between them keeps the period somebody chose.
 */
export function WindowPicker({
  days,
  onDays,
}: {
  days: number;
  onDays: (days: number) => void;
}) {
  return (
    <ViewSwitch
      options={WINDOW_CHOICES.map((choice) => ({ value: String(choice), label: `${choice} days` }))}
      value={String(days)}
      onChange={(choice) => onDays(Number(choice))}
      label="Window"
      role="radiogroup"
      optionTestID={(choice) => `admin-window-${choice}`}
    />
  );
}

const makeStyles = () =>
  StyleSheet.create({
    top: {
      flexDirection: "row",
      alignItems: "flex-end",
      justifyContent: "space-between",
      gap: space.x4,
    },
    titles: { flexShrink: 1, gap: 2 },
    titleCompact: {
      fontSize: touchType.title,
      lineHeight: leading(touchType.title, 1.25),
    },
    subCompact: { fontSize: pointerType.lede, lineHeight: leading(pointerType.lede, 1.5) },

    tabs: { marginTop: 18 },
    words: { columnGap: 18 },
    tabsCompact: { marginTop: space.x3, marginHorizontal: -space.x4, flexGrow: 0 },
    tabsCompactContent: { paddingHorizontal: space.x4 },

    windowRow: { marginTop: space.x4, flexDirection: "row" },
  });
