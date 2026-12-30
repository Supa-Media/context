import { useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { floatingStackBottom, useBottomChromeHeight } from "../app/bottomChrome";
import { CORNER_GAP, CORNER_KEY, registerCornerControl } from "../app/cornerControl";
import { FocusRing } from "../design/components/FocusRing";
import { Icon, type IconName } from "../design/components/Icon";
import { Menu } from "../design/components/Menu";
import { useMenuAnchor } from "../design/components/menuAnchor";
import type { Anchor } from "../design/components/popoverPlacement";
import { useColors, useThemedStyles, type Colors, type Shadows } from "../design/theme";
import { radii } from "../design/tokens";
import { useMeetingShown } from "../meetings/shownMeeting";
import { trackButton } from "../observability/client";
import type { MenuItem } from "./files/menuItem";
import type { Makes } from "./phoneShell/makeMenu";

type CreateId = "note" | "csv" | "drawing" | "record" | "folder";

/**
 * The big + in the bottom-right corner of the console on a computer: a note, a
 * table, a drawing, a meeting, a folder.
 *
 * It was taken out on Dec 10, 2026 (#664) and Seyi asked for it back on Dec 30,
 * so it stays unless Seyi says otherwise
 * (docs/decisions/app-and-console/quick-create-and-activity-feed.md). The
 * layout mounts it, not the note editor, so it is there on a folder and on the
 * map as well as on a note.
 *
 * The rows are `useMakes`, the phone's New key's own list, so both make the
 * same thing in the same place, and a row this person cannot use is not drawn.
 */
export function CreateButton({ makes }: { makes: Makes }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const { ref, measure } = useMenuAnchor();
  const [at, setAt] = useState<Anchor | null>(null);
  const [focused, setFocused] = useState(false);
  const bottom = floatingStackBottom(0, useBottomChromeHeight());
  // The recorder floats at the foot of this page, and beside a side panel the two would meet.
  const recorderHere = useMeetingShown();
  const items = itemsFor(makes);
  const drawn = items.length > 0 && !recorderHere;

  // So dictation's failure card can stand over this button. See `cornerControl.ts`.
  useEffect(
    () => (drawn ? registerCornerControl((answer) => ref.current?.measureInWindow((x, y, width, height) => answer({ x, y, width, height }))) : undefined),
    [drawn, ref],
  );

  if (!drawn) return null;

  const choose = (id: CreateId) => {
    setAt(null);
    // A new note is counted where every new note is (`newNoteHere`).
    if (id === "drawing") trackButton("new_drawing");
    if (id === "record") trackButton("new_meeting");
    if (id === "folder") trackButton("new_folder");
    if (id === "note") makes.note?.onPress();
    else makes[id]?.();
  };

  return (
    <View style={[styles.dock, { bottom }]}>
      <Pressable
        ref={ref}
        onPressIn={makes.note?.onIntent}
        onPress={() => measure(setAt)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        role="button"
        accessibilityLabel="New"
        aria-haspopup="menu"
        aria-expanded={at !== null}
        testID="console-create"
        style={(state) => [styles.key, styles.bare, ((state as { hovered?: boolean }).hovered === true || at !== null) && styles.lit, state.pressed && styles.pressed]}
      >
        <FocusRing visible={focused} radius={CORNER_KEY / 2} />
        <Icon name="plus" size={24} color={colors.accent} />
      </Pressable>
      {at === null ? null : <Menu<CreateId> title="New" anchor={at} items={items} onSelect={choose} onDismiss={() => setAt(null)} />}
    </View>
  );
}

/** Seyi's four first, in the order they were asked for, then the folder they can go in. */
const ROWS: readonly { id: CreateId; label: string; icon: IconName }[] = [
  { id: "note", label: "New note", icon: "file" },
  { id: "csv", label: "New table", icon: "table" },
  { id: "drawing", label: "New drawing", icon: "pencil" },
  { id: "record", label: "New meeting", icon: "mic" },
  { id: "folder", label: "New folder", icon: "folder" },
];

const itemsFor = (makes: Makes): MenuItem<CreateId>[] =>
  ROWS.filter(({ id }) => makes[id] !== undefined).map(({ id, label, icon }) => ({ id, label, leading: <Icon name={icon} size={16} />, testID: `create-${id}` }));

const makeStyles = (colors: Colors, shadows: Shadows) =>
  StyleSheet.create({
    // The ring is `FocusRing`'s; the browser's own would be a second one.
    bare: { outlineStyle: "none" } as object,
    dock: { position: "absolute", right: CORNER_GAP, zIndex: 5 },
    key: {
      width: CORNER_KEY,
      height: CORNER_KEY,
      borderRadius: radii.pill,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.menuSurface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.lineStrong,
      boxShadow: shadows.floating,
    },
    lit: { backgroundColor: colors.surface3 },
    pressed: { opacity: 0.82 },
  });
