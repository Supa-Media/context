import { useRef, type ReactNode } from "react";
import { Modal, PanResponder, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { PressRow } from "../design/components/Button";
import { HereMark } from "../design/components/HereMark";
import { Text } from "../design/components/Text";
import { useThemedStyles, type Colors, type Shadows } from "../design/theme";
import { fonts, layout, radii, space, touchType } from "../design/tokens";
import { useReducedMotion } from "../design/useReducedMotion";
import type { AccountCardRow, AccountCardSection } from "./AccountCard";

/**
 * The phone's account sheet: what the @name in the top-left corner opens.
 *
 * Redrawn to the approved account menu (guide section 4, Dec 8): the
 * workspaces first, one hairline, then the quieter rows in text2. No header
 * block, no boxed places, no red Sign out; the workspace you are in carries a
 * blue highlighter swipe, not a tick.
 *
 * ## Why it is its own sheet, not the shared `Menu`
 *
 * It was the shared `Menu` sheet (the one a note's ••• opens) fed the
 * pointer card's rows, and Dev2 called it awful (2026-11-06, screenshots of
 * it): the menu row draws its mark, *then* the tick gutter, *then* the label,
 * so every workspace name started further right than @shared, New workspace
 * and Settings. A workspace that had changed got a second line saying
 * "changed", and eleven actions ran down one list with Sign out below the
 * fold. A file menu is a list of verbs; this is a place you go from, and it
 * was drawn like the verbs.
 *
 * The approved boards (project files `settings-redesign-2026-11-06/`):
 *
 *  - **Your name**, with the sun beside it: Light or Dark mode is one press
 *    and no longer a row.
 *  - **Four buttons** for the places: Settings, Meetings, Tex, Trash.
 *  - **Workspaces**, every one on one left edge: the mark in a fixed slot, the
 *    name, "yours" on the same line, and the tick or the changed dot at the
 *    right edge, where neither moves the name.
 *  - **The rest**, one line each, a value at the right ("3 left", "16 ·
 *    fine"), Sign out last.
 *
 * No Cancel row: a pull down on its top or a tap outside closes it, as every
 * iOS sheet does, and the sheet now fits without scrolling.
 *
 * The rows are the same `AccountCardRow`s the pointer card draws, so the
 * conditions on them stay in `SwitcherMenu` and cannot fork; this file only
 * decides where each one goes. `testID="menu-sheet"` is kept: it is what
 * every test and the e2e suite know the phone's sheet by.
 */
export function AccountSheet({
  title,
  appearance,
  places,
  workspaces,
  rest,
  onSelect,
  onDismiss,
}: {
  title: string;
  /** The light or dark switch, drawn as the first quiet row. */
  appearance?: AccountCardRow;
  /** Settings, Meetings, Tex, Vault and Trash, in that order. */
  places: readonly AccountCardRow[];
  workspaces: readonly AccountCardRow[];
  rest: readonly AccountCardRow[];
  onSelect: (id: string) => void;
  onDismiss: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  /*
    A pull down on the top of the sheet (the handle) closes it,
    which is what stands in for the Cancel row this sheet no longer has. Only
    the top: the list below scrolls, and a scroll must never close it.
  */
  const pull = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, gesture) => gesture.dy > 8 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
      onPanResponderRelease: (_, gesture) => {
        if (gesture.dy > 60 || gesture.vy > 0.8) onDismiss();
      },
    }),
  ).current;
  const pick = (id: string) => {
    onSelect(id);
    onDismiss();
  };

  return (
    <Modal aria-label={title} transparent visible animationType={reduced ? "none" : "slide"} onRequestClose={onDismiss}>
      <Pressable tabIndex={-1} style={styles.scrim} accessible={false} accessibilityLabel="Close menu" onPress={onDismiss}>
        {/* Swallows presses inside the sheet, so only the scrim dismisses. */}
        <Pressable
          tabIndex={-1}
          style={[styles.sheet, { paddingBottom: insets.bottom + space.x2 }]}
          accessible={false}
          onPress={() => {}}
          accessibilityLabel={title}
          testID="menu-sheet"
        >
          <View {...pull.panHandlers}>
            <View aria-hidden style={styles.handle} />
          </View>

          <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
            {workspaces.length === 0 ? null : (
              <>
                <Text style={styles.group}>Workspaces</Text>
                {workspaces.map((row) => (
                  <SheetRow key={row.id} row={row} inline onPress={() => pick(row.id)} />
                ))}
              </>
            )}

            {places.length + rest.length + (appearance === undefined ? 0 : 1) === 0 ? null : (
              <>
                {workspaces.length === 0 ? null : <View aria-hidden style={styles.rule} />}
                {places.map((row) => (
                  <SheetRow key={row.id} row={row} quiet onPress={() => pick(row.id)} />
                ))}
                {appearance === undefined ? null : (
                  <SheetRow row={appearance} quiet onPress={() => pick(appearance.id)} />
                )}
                {rest.map((row) => (
                  <SheetRow key={row.id} row={row} quiet onPress={() => pick(row.id)} />
                ))}
              </>
            )}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

/**
 * One line: a mark in a fixed slot, then the label. `inline` puts the detail
 * beside the label ("@seyi yours"), where it describes the name, not a value.
 * The workspace you are in is a blue highlighter swipe behind its name; a
 * changed workspace (or an unread What's new, or @shared) is drawn in bold.
 * `quiet` is the group under the hairline: text2 words.
 */
function SheetRow({
  row,
  inline = false,
  quiet = false,
  onPress,
}: {
  row: AccountCardRow;
  inline?: boolean;
  quiet?: boolean;
  onPress: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  /*
    "Changed" is the same thing the card bolds: a row whose badge is up
    (@shared, What's new) or a workspace whose accessible name says it changed.
    Its own words carry that for a screen reader, so nothing extra is drawn.
  */
  const changed = row.badge === true || (row.accessibilityLabel !== undefined && row.accessibilityLabel !== row.label);
  const words = (
    <Text
      numberOfLines={1}
      style={[
        styles.label,
        quiet ? styles.quiet : null,
        changed ? styles.bold : null,
        row.danger === true ? styles.danger : null,
        row.checked === true ? styles.labelHere : null,
      ]}
      testID={`sheet-label-${row.id}`}
    >
      {row.label}
      {inline && row.detail !== undefined && row.checked !== true ? <Text style={styles.inlineDetail}>{`  ${row.detail}`}</Text> : null}
    </Text>
  );
  return (
    <PressRow
      accessibilityLabel={row.accessibilityLabel ?? row.label}
      ariaChecked={row.checked}
      onPress={onPress}
      radius={0}
      style={styles.row}
      hoverStyle={styles.rowHover}
      testID={row.testID}
    >
      <View style={styles.slot}>{row.leading}</View>
      {row.checked === true ? (
        /* The shared "where you are" swipe, behind the name only (UI guide section 4, the approved mock). */
        <>
          <HereMark seed={row.label} group="account" style={styles.current} testID={`sheet-current-${row.id}`}>
            {words}
          </HereMark>
          {inline && row.detail !== undefined ? <Text style={styles.inlineDetail}>{row.detail}</Text> : null}
        </>
      ) : (
        words
      )}
      {!inline && row.detail !== undefined ? (
        <Text numberOfLines={1} style={styles.value}>
          {row.detail}
        </Text>
      ) : null}
    </PressRow>
  );
}

/** The places the phone's sheet draws as its buttons, in this order. */
const SHEET_PLACES = ["settings", "meetings", "tex", "vault", "trash"] as const;

/**
 * The card's sections, laid out for the phone's sheet (`AccountSheet`): the
 * workspaces first, then Settings, Meetings, Tex, Vault and Trash, the light or
 * dark switch, and everything else one line each with the exits last. Every row is the card's own
 * (`SwitcherMenu` builds them), so the conditions that decide whether a row
 * exists stay in one place.
 */
export function phoneSheetParts(sections: readonly AccountCardSection[]): {
  appearance?: AccountCardRow;
  places: AccountCardRow[];
  workspaces: AccountCardRow[];
  rest: AccountCardRow[];
} {
  const rows = (key: string) => sections.find((section) => section.key === key)?.rows ?? [];
  const others = rows("places");
  const isPlace = (row: AccountCardRow) => (SHEET_PLACES as readonly string[]).includes(row.id);
  return {
    appearance: others.find((row) => row.id === "appearance"),
    places: others.filter(isPlace),
    workspaces: rows("workspaces"),
    rest: [...others.filter((row) => !isPlace(row) && row.id !== "appearance"), ...rows("exits")],
  };
}

/** The mark slot: a workspace mark's size, so every label starts on one edge. */
export const SHEET_MARK = 28;

/** A glyph sized for the slot, for rows that have no workspace mark. */
export function SlotIcon({ children }: { children: ReactNode }) {
  return <View style={{ width: SHEET_MARK, height: SHEET_MARK, alignItems: "center", justifyContent: "center" }}>{children}</View>;
}

const makeStyles = (colors: Colors, shadows: Shadows) =>
  StyleSheet.create({
    scrim: { flex: 1, backgroundColor: "rgba(3,3,4,.72)", justifyContent: "flex-end" },
    sheet: {
      borderTopLeftRadius: radii.floating,
      borderTopRightRadius: radii.floating,
      backgroundColor: colors.surface2,
      paddingTop: space.x2,
      maxHeight: "92%",
      boxShadow: shadows.rising,
    },
    handle: {
      alignSelf: "center",
      width: 38,
      height: 5,
      borderRadius: radii.pill,
      backgroundColor: colors.lineStrong,
      marginBottom: space.x2,
    },
    list: { flexGrow: 0 },
    listContent: { paddingBottom: space.x2 },
    group: {
      fontFamily: fonts.body,
      fontSize: touchType.meta + 0.5,
      color: colors.muted,
      paddingHorizontal: space.x5,
      paddingTop: space.x1,
      paddingBottom: space.x1,
    },
    rule: { height: 1, backgroundColor: colors.line, marginVertical: space.x2 },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.x3,
      minHeight: layout.minTouchTarget + 4,
      paddingHorizontal: space.x5,
    },
    rowHover: { backgroundColor: colors.surface3 },
    slot: { width: SHEET_MARK, height: SHEET_MARK, alignItems: "center", justifyContent: "center" },
    label: { flex: 1, minWidth: 0, fontFamily: fonts.body, fontSize: touchType.body, fontWeight: "400", color: colors.text },
    /** Inside the swipe the name keeps its own size, so the mark fits the word. */
    labelHere: { flex: 0 },
    inlineDetail: { fontSize: touchType.meta + 2, color: colors.muted },
    value: { flexShrink: 0, maxWidth: "45%", fontFamily: fonts.body, fontSize: touchType.ui - 1, color: colors.muted },
    danger: { color: colors.crit },
    quiet: { color: colors.text2 },
    bold: { fontWeight: "700" },
    /** The swipe is a touch wider than the word, so it reads as marked. */
    current: { alignSelf: "center", flexShrink: 1, minWidth: 0, paddingHorizontal: space.x1, marginRight: space.x2 },
  });
