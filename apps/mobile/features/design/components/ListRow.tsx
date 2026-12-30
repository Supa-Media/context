import { isValidElement, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { densityFor } from "../../app/frame";
import { pointerType, radii, space, touchType } from "../tokens";
import { useColors, useThemedStyles, type Colors } from "../theme";
import { useTurnedOn } from "../useEased";
import { FocusRing } from "./FocusRing";
import { Icon } from "./Icon";
import type { IconName } from "./icons/names";
import { SketchBox } from "./sketch/SketchBox";
import { StatusSizeContext } from "./StatusWords";
import { Text } from "./Text";

/** The words in what a row draws, for a screen reader: a string, or what a `RowFact` or a status holds. */
function wordsOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(wordsOf).filter((each) => each !== "").join(", ");
  return isValidElement<{ children?: ReactNode }>(node) ? wordsOf(node.props.children) : "";
}

/** How far a row's hover fill, and its focus ring, reach past its words. */
const REACH = 12;
const GAP = 14;
/** A person's or a workspace's round picture at the start of a row. */
export const ROW_FACE = 26;
/** Where a row with a face or an icon starts its words, for a line of the list that is not a row. */
export const ROW_WORDS = ROW_FACE + GAP;
/** An icon's column is a face's, so the names in a list line up whichever a row has. */
const ROW_ICON = ROW_FACE;

/** A row's quiet words, and a status beside them. */
const FACT = { fontSize: pointerType.meta, lineHeight: 17 } as const;

export interface ListRowProps {
  title: string;
  /** One fact under the name: "From Tomas". A `StatusWords` where the fact is a status. */
  sub?: ReactNode;
  /** The round picture, `ROW_FACE` across. A row has a face, an icon, or neither. */
  face?: ReactNode;
  icon?: IconName;
  /** On the right: a time, a count or a status. Never a button: it would sit inside the row's press. */
  side?: ReactNode;
  /** A button of the row's own ("Restore"), after `side`. It sits beside the row's press, so each has its own click, focus and name. */
  button?: ReactNode;
  /** Not seen yet: the name in bold. */
  fresh?: boolean;
  /** The row that is open or chosen: the highlighter behind its name. */
  picked?: boolean;
  /** A row that opens in place: whether it is open. Draws the arrow at its end. */
  expanded?: boolean;
  /** A name, never a title: one line with an ellipsis (UI guide section 7, Long words). Two lines when absent. */
  oneLine?: boolean;
  /** `sub` is two facts, one to a line on a phone: the row there has more room above and below. */
  stacked?: boolean;
  /** Greyed: kept, and does nothing now. */
  idle?: boolean;
  onPress?: () => void;
  /** What pressing it is called to a screen reader; by default the title, its fact and what is on the right. */
  label?: string;
  role?: "button" | "link";
  testID?: string;
}

/**
 * The one list row (the approved mock, Dev, 2026-12-24): a face or an icon, a
 * name with one fact under it, and one thing on the right. The hairline between
 * two rows starts at the words. Rows go in a `ListGroup`, which hides the first
 * one's line. A list somebody sorts by its columns is a `Table`.
 */
export function ListRow({ title, sub, face, icon, side, button, fresh = false, picked = false, expanded, oneLine = false, stacked = false, idle = false, onPress, label, role = "button", testID }: ListRowProps) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const touch = densityFor(useWindowDimensions().width) === "compact";
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const start = face !== undefined || icon !== undefined ? ROW_WORDS : 0;
  const justPicked = useTurnedOn(picked);
  const name = (
    <Text numberOfLines={oneLine ? 1 : 2} style={[styles.name, touch && styles.nameTouch, fresh && styles.fresh, picked && styles.picked]}>
      {title}
    </Text>
  );
  const line = <View style={[styles.line, { left: REACH + start }]} pointerEvents="none" />;
  const body = (
    <StatusSizeContext.Provider value={FACT}>
      {button === undefined ? line : null}
      {face !== undefined ? (
        <View style={styles.face} aria-hidden>
          {face}
        </View>
      ) : icon !== undefined ? (
        <View style={styles.icon} aria-hidden>
          <Icon name={icon} size={touch ? 20 : 18} />
        </View>
      ) : null}
      <View style={[styles.words, touch && stacked && styles.wordsStacked, idle && styles.idle]}>
        {picked ? (
          <SketchBox look="pick" color={colors.pickWash} seed={`list:${title}`} arrives={justPicked} style={[styles.pick, oneLine && styles.pickFits]}>
            {name}
          </SketchBox>
        ) : (
          name
        )}
        {typeof sub === "string" ? <RowFact>{sub}</RowFact> : sub}
      </View>
      {side === undefined || side === null ? null : <View style={styles.end}>{typeof side === "string" ? <RowFact>{side}</RowFact> : side}</View>}
      {expanded === undefined ? null : <Icon name={expanded ? "chevronDown" : "chevronRight"} size={16} />}
    </StatusSizeContext.Provider>
  );
  const short = sub === undefined || sub === null;
  const shape = [styles.row, touch && styles.rowTouch, touch && stacked && styles.stackedTouch, short && (touch ? styles.shortTouch : styles.short), button !== undefined && styles.beside];
  const row = onPress === undefined ? (
    <View style={shape} testID={testID}>
      {body}
    </View>
  ) : (
    <Pressable
      role={role}
      accessibilityLabel={label ?? [title, wordsOf(sub), wordsOf(side)].filter((each) => each !== "").join(", ")}
      {...(picked ? { "aria-current": true } : {})}
      {...(expanded === undefined ? {} : { "aria-expanded": expanded })}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={({ pressed }) => [shape, hovered && !touch && button === undefined && styles.hover, pressed && styles.pressed]}
      testID={testID}
    >
      {body}
      {/* Inside: a `ListGroup` cuts at its rows' edges, and showed only the ring's foot. */}
      <FocusRing visible={focused} radius={radii.control} inside />
    </Pressable>
  );
  if (button === undefined) return row;
  // The line and the hover fill are the whole row's, so they reach under the button too.
  return (
    <View style={[styles.withButton, hovered && !touch && styles.hover]}>
      {line}
      {row}
      <View style={styles.button}>{button}</View>
    </View>
  );
}

/** A row's quiet words, under the name or on the right: "From Tomas", "2 hr". */
export function RowFact({ children, wrap = false, testID }: { children: ReactNode; /** A setting's explanation, which may need a second line. */ wrap?: boolean; testID?: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Text {...(wrap ? {} : { numberOfLines: 1 })} style={styles.fact} testID={testID}>
      {children}
    </Text>
  );
}

/** Rows under one heading ("Today"), with an optional fact on the heading's right. */
export function ListGroup({ title, aside, children, testID }: { title?: string; aside?: ReactNode; children: ReactNode; testID?: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View testID={testID}>
      {title === undefined ? null : <GroupHeading aside={aside}>{title}</GroupHeading>}
      {/* Every row draws the line above it; the list is moved up by it and cut, so the first one's never shows. */}
      <View style={styles.clip}>
        <View style={styles.up}>{children}</View>
      </View>
    </View>
  );
}

/** A group's heading in a list or a table: 13 bold in ink (16 on a phone), never grey and never small. */
export function GroupHeading({ children, aside, testID }: { children: ReactNode; aside?: ReactNode; testID?: string }) {
  const styles = useThemedStyles(makeStyles);
  const touch = densityFor(useWindowDimensions().width) === "compact";
  return (
    <View style={styles.heading} testID={testID}>
      <Text role="heading" aria-level={3} style={[styles.headingWords, touch && styles.headingTouch]}>
        {children}
      </Text>
      {typeof aside === "string" ? <RowFact>{aside}</RowFact> : aside}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    clip: { overflow: "hidden", marginHorizontal: -REACH },
    up: { marginTop: -1 },
    row: { flexDirection: "row", alignItems: "center", gap: GAP, minHeight: 52, paddingVertical: 6, paddingHorizontal: REACH, borderRadius: radii.control, outlineStyle: "none" } as never,
    beside: { flex: 1, minWidth: 0 },
    withButton: { flexDirection: "row", alignItems: "center", borderRadius: radii.control },
    button: { flexShrink: 0, paddingRight: REACH },
    short: { minHeight: 40 },
    rowTouch: { minHeight: 60 },
    stackedTouch: { paddingVertical: 10 },
    shortTouch: { minHeight: 48 },
    line: { position: "absolute", top: 0, right: REACH, height: 1, backgroundColor: colors.line },
    hover: { backgroundColor: colors.chipFill },
    pressed: { opacity: 0.7 },
    face: { width: ROW_FACE, height: ROW_FACE, alignItems: "center", justifyContent: "center", flexShrink: 0 },
    icon: { width: ROW_ICON, alignItems: "center", flexShrink: 0 },
    words: { flex: 1, minWidth: 0, gap: 1 },
    wordsStacked: { gap: 2 },
    idle: { opacity: 0.45 },
    name: { fontSize: pointerType.ui, lineHeight: 18, color: colors.text },
    nameTouch: { fontSize: touchType.ui, lineHeight: 22 },
    fresh: { fontWeight: "600" },
    picked: { fontWeight: "600", color: colors.pickInk },
    // The swipe reaches a little past the word on each side, and the word stays in the column.
    pick: { alignSelf: "flex-start", marginLeft: -5, paddingHorizontal: 5 },
    // A one-line name is cut to the row, and the swipe with it.
    pickFits: { maxWidth: "100%" },
    fact: { ...FACT, color: colors.muted, fontVariant: ["tabular-nums"] },
    end: { flexShrink: 0, maxWidth: "45%", alignItems: "flex-end", gap: 1 },
    heading: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: space.x3, marginBottom: space.x1 },
    headingWords: { fontSize: pointerType.ui, lineHeight: 20, fontWeight: "600", color: colors.text, flexShrink: 1 },
    headingTouch: { fontSize: touchType.ui, lineHeight: 22 },
  });
