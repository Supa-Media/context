import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View, type Role } from "react-native";
import type { MenuItem } from "../../console/files/menu";
import { fonts, pointerType, radii, space, touchType } from "../tokens";
import { DETAIL_BLOCK, GROUP_NAME_HEIGHT, ICON_BLOCK, ICON_SIZE, PADDING_X, ROW_HEIGHT, ROW_REACH, SEPARATOR_BLOCK, TITLE_LINE, TOUCH_ROW_MIN_HEIGHT } from "./menuGeometry";
import { menuIcon } from "./menuIcons";
import { useColors, useThemedStyles, type Colors } from "../theme";
import { Icon } from "./Icon";
import { SketchBox } from "./sketch/SketchBox";
import { Text } from "./Text";

/**
 * The menu's rows, shared by its presentations: the wide popover and the
 * compact popover on the web (`Menu.web.tsx`), and the native menu (`Menu.tsx`).
 * Every presentation opens from its button (UI guide 3-components, row "Menu");
 * nothing here decides where the box goes or how big it is.
 */

/**
 * One row, every presentation, drawn like a row of the app's lists: a drawing,
 * the words, a hairline from the words to the edge (Dev, 2026-12-24: "it also
 * just doesnt look like it matches the rest of the app").
 *
 * It takes flat fields rather than a `MenuItem` because the back row is chrome
 * rather than a menu item.
 *
 * `touch` changes density and nothing else: the height is a floor the label may
 * exceed, and there is no chord column, whatever it was handed.
 *
 * The setting in force (`checked`) is the highlighter behind its words, as a
 * pick is everywhere else.
 */
/**
 * `menuitemradio` where the row carries a state, `menuitem` where it does not.
 *
 * Saying so is not decoration: a screen reader announcing "Use the folder's
 * setting" with no mention of its being the one in force has given a blind
 * reader strictly less than the check gives everybody else — on the control
 * that decides who can read a note.
 *
 * React Native's `Role` union predates this menu and has no `menuitemradio` in
 * it. react-native-web writes the value straight through to the DOM and on the
 * web ARIA is the authority, so the cast is correct and it is contained here
 * rather than spread across the element. `aria-checked` rides with it because
 * the two are only valid together — a `menuitemradio` with no state and a
 * `menuitem` with one are each invalid ARIA.
 */
function roleFor(checked: boolean | undefined, option: boolean): {
  role: Role;
  "aria-checked"?: boolean;
  "aria-selected"?: boolean;
} {
  if (option) return { role: "option", "aria-selected": checked === true };
  if (checked === undefined) return { role: "menuitem" };
  return { role: "menuitemradio" as Role, "aria-checked": checked };
}

export function Row({
  id,
  label,
  detail,
  value,
  whole = false,
  accessibilityLabel,
  leading,
  gutter = false,
  ruled = false,
  height = ROW_HEIGHT,
  touch,
  danger = false,
  shortcut,
  submenu = false,
  checked,
  disabled = false,
  focused = false,
  option = false,
  onActivate,
  onHover,
  testID,
}: {
  id: string;
  label: string;
  /** A second line, for an outcome the verb cannot carry alone. */
  detail?: string;
  /** What the row is set to now, at its right. See `MenuItem.value`. */
  value?: string;
  /** On touch, the label wraps. See `MenuItem.whole`. */
  whole?: boolean;
  /** The accessible name, where the visible label is not a whole one. */
  accessibilityLabel?: string;
  /** A mark before the label. Decorative — the accessible name is `label`. */
  leading?: ReactNode;
  /** Keep the room for a drawing, because another row of this menu has one. */
  gutter?: boolean;
  /** A hairline above it: every row but the first of a group. */
  ruled?: boolean;
  /** A pointer row's height in this menu (`pointerRowHeight`). */
  height?: number;
  touch: boolean;
  danger?: boolean;
  shortcut?: string;
  submenu?: boolean;
  /**
   * The setting in force, where "in force" is a question with an answer.
   *
   * `false` and `undefined` are different: `false` is one of a radio group and
   * says so to a screen reader. See `MenuItem.checked`.
   */
  checked?: boolean;
  /**
   * Present, drawn dimmed, and does not fire. See `MenuItem.disabled` for why
   * this exists at all when the file menu's rule is absence.
   */
  disabled?: boolean;
  focused?: boolean;
  /** One of the results under a search field, not an act of a menu. */
  option?: boolean;
  onActivate: () => void;
  onHover?: () => void;
  /** `MenuItem.testID`, or the `menu-item-<id>` default. */
  testID?: string;
}) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const [hovered, setHovered] = useState(false);
  // A disabled row must not light up either: a hover highlight on something
  // that will not fire is the control promising a press it does not honour.
  const lit = (hovered || focused) && !disabled;
  const icon = menuIcon(id);

  return (
    <Pressable
      {...roleFor(checked, option)}
      accessibilityLabel={accessibilityLabel ?? label}
      testID={testID ?? `menu-item-${id}`}
      aria-disabled={disabled || undefined}
      onPress={disabled ? undefined : onActivate}
      onHoverIn={() => {
        setHovered(true);
        onHover?.();
      }}
      onHoverOut={() => setHovered(false)}
      style={[styles.row, touch ? styles.rowTouch : { height: height + (detail === undefined ? 0 : DETAIL_BLOCK) }, disabled && styles.rowOff]}
    >
      {ruled ? <View aria-hidden style={[styles.rule, { left: PADDING_X + (gutter ? ICON_BLOCK : 0) }]} /> : null}
      {lit ? <View aria-hidden style={styles.lit} /> : null}
      {gutter ? <View style={styles.gutter}>{leading ?? (icon === undefined ? null : <Icon name={icon} size={ICON_SIZE} {...(danger ? { color: colors.crit } : {})} />)}</View> : leading}
      {/*
        One column, so a detail line stacks under its label instead of sitting
        beside it and pushing the chord and the chevron off the edge.
      */}
      <View style={[styles.labelColumn, checked === true && styles.pickedColumn]} testID={`menu-labels-${id}`}>
        <SketchBox look={checked === true ? "pick" : null} color={colors.pickWash} seed={`menu:${label}`} style={[styles.held, checked === true && styles.pickedReach]}>
          <Text
            variant={touch ? "treeTouch" : "tree"}
            numberOfLines={touch && whole ? 2 : 1}
            testID={`menu-label-${id}`}
            style={[styles.label, danger && styles.dangerLabel, checked === true && styles.pickedLabel]}
          >
            {label}
          </Text>
        </SketchBox>
        {detail === undefined ? null : (
          <Text variant="treeMeta" numberOfLines={2} style={checked === true && styles.pickedReach} testID={`menu-detail-${id}`}>
            {detail}
          </Text>
        )}
      </View>
      {value === undefined ? null : (
        <Text variant="treeMeta" numberOfLines={1} style={styles.value} testID={`menu-value-${id}`}>
          {value}
        </Text>
      )}
      {touch || shortcut === undefined ? null : (
        <Text variant="treeMeta" style={styles.shortcut}>
          {shortcut}
        </Text>
      )}
      {!submenu ? null : (
        <View style={styles.chevron}>
          <Icon name="chevronRight" size={16} color={touch ? colors.muted : undefined} />
        </View>
      )}
    </Pressable>
  );
}

/** What the menu is about, above its rows: a little over the size of a row's words, never a page title. */
export function MenuHeading({ title, detail, touch }: { title: string; detail?: string; touch: boolean }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.heading}>
      <Text numberOfLines={1} role="heading" aria-level={2} testID="menu-title" style={[styles.title, touch && styles.titleTouch]}>
        {title}
      </Text>
      {detail === undefined ? null : (
        <Text variant="treeMeta" numberOfLines={1} testID="menu-title-detail">
          {detail}
        </Text>
      )}
    </View>
  );
}

/** `separatorBefore`: the air between two groups. */
export function Separator() {
  return <View aria-hidden style={{ height: SEPARATOR_BLOCK }} />;
}

export function ItemRow({
  item,
  touch,
  first,
  gutter,
  height,
  focused,
  onActivate,
  onHover,
}: {
  item: MenuItem<string>;
  touch: boolean;
  /** The first row under the title or the box's own edge. */
  first: boolean;
  gutter: boolean;
  height?: number;
  focused?: boolean;
  onActivate: () => void;
  onHover?: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  if (item.groupName === true) {
    return (
      <View style={[styles.groupName, item.leading !== undefined && styles.groupMark]} testID={`menu-item-${item.id}`}>
        {item.leading}
        <Text variant="treeMeta" numberOfLines={1}>
          {item.label}
        </Text>
      </View>
    );
  }
  return (
    <Row
      id={item.id}
      label={item.label}
      detail={item.detail}
      value={item.value}
      whole={item.whole}
      leading={item.leading}
      gutter={gutter}
      ruled={!first && item.separatorBefore !== true}
      height={height}
      touch={touch}
      danger={item.danger === true}
      shortcut={item.shortcut}
      submenu={item.items !== undefined}
      checked={item.checked}
      disabled={item.disabled === true}
      focused={focused}
      onActivate={onActivate}
      onHover={onHover}
      testID={item.testID}
    />
  );
}

const makeStyles = (colors: Colors) => StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: PADDING_X },
  rowTouch: { minHeight: TOUCH_ROW_MIN_HEIGHT, paddingVertical: space.x2 },
  rule: { position: "absolute", top: 0, right: PADDING_X, height: 1, backgroundColor: colors.line },
  /** Hover and keyboard focus are the same state, on purpose: there is one lit row at a time whichever device moved it. */
  lit: { position: "absolute", top: 3, bottom: 3, left: PADDING_X - ROW_REACH, right: PADDING_X - ROW_REACH, borderRadius: radii.control, backgroundColor: colors.line },
  gutter: { width: ICON_SIZE, alignItems: "center", justifyContent: "center" },
  label: { flexShrink: 1, color: colors.text },
  /** The label and its detail, stacked. */
  labelColumn: { flexShrink: 1, gap: 2, justifyContent: "center", alignItems: "flex-start" },
  /** A long name stops at the row and ends in "…", never past the menu. */
  held: { maxWidth: "100%" },
  /**
   * The highlighter stands 6 outside the words, and the column makes the room for it. With the reach taken out of the
   * box itself, `held` measured it against a column 12 too narrow, and a short name was cut with the row empty beside it.
   */
  pickedColumn: { marginHorizontal: -6 },
  pickedReach: { paddingHorizontal: 6 },
  pickedLabel: { color: colors.pickInk, fontWeight: "600" },
  dangerLabel: { color: colors.crit },
  /** Present but unavailable. See `MenuItem.disabled`. */
  rowOff: { opacity: 0.4 },
  shortcut: { marginLeft: "auto" },
  /** `MenuItem.value`: pushed right, and the first thing to give way to a long label. */
  value: { marginLeft: "auto", flexShrink: 1, maxWidth: "50%", color: colors.muted, textAlign: "right" },
  chevron: { marginLeft: "auto" },
  groupName: { height: GROUP_NAME_HEIGHT, justifyContent: "center", paddingHorizontal: PADDING_X },
  groupMark: { flexDirection: "row", alignItems: "center", justifyContent: "flex-start", gap: space.x2 },
  heading: { paddingHorizontal: PADDING_X, paddingTop: space.x2, paddingBottom: 6 },
  title: { fontFamily: fonts.reading, fontSize: pointerType.lede, lineHeight: TITLE_LINE, fontWeight: "600", color: colors.text },
  titleTouch: { fontSize: touchType.ui },
});
