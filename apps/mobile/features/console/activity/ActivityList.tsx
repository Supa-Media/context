import { View, StyleSheet } from "react-native";
import { PressRow } from "../../design/components/Button";
import { Icon, type IconName } from "../../design/components/Icon";
import { Text } from "../../design/components/Text";
import { pointerType, radii, space } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import {
  markFor,
  relativeWhen,
  rowText,
  rows,
  targetOf,
  type ActivityEntry,
  type ActivityMark,
} from "./activity";

/**
 * The list of what changed, drawn once and used in both places it appears.
 *
 * The popover over the file tree and `activity.md` opened as a page are the
 * same rows at two widths — so they are the same component, and the only thing
 * either of them decides is how much room it has. Two copies of a row is two
 * places for the privacy filter's output to be drawn differently.
 *
 * ## Hue is spent on one thing
 *
 * The marks are `chromeMuted`, every one of them, and the only colour in the
 * list is the unread line's petrol. `docs/decisions/app-and-console.md` rations
 * hue by meaning, and "a note was revised" is not a status: a list where every
 * row is a different colour is a list where the one row that matters cannot be
 * found. The kind is carried by the glyph and by the sentence.
 */

/**
 * A mark per kind, from the set the console already draws.
 *
 * `sparkle` for a saved session because that is this product's mark for an AI
 * client's own work everywhere else, and a session is exactly that; `eye` for a
 * widening because the visibility control it mirrors is drawn with the same
 * glyph.
 */
const MARKS: Record<ActivityMark, IconName> = {
  added: "plus",
  revised: "pencil",
  moved: "exchange",
  archived: "collapse",
  published: "eye",
  meeting: "mic",
  session: "sparkle",
  remembered: "pin",
};

export function ActivityList({
  entries,
  seenAt,
  now,
  onOpen,
  empty,
}: {
  entries: readonly ActivityEntry[];
  /** When this reader last caught up, or `null` for never. */
  seenAt: number | null;
  /**
   * Passed in rather than read from the clock here.
   *
   * Every relative time on screen has to agree — "4 min" beside "Today" beside
   * "since you looked" — and three components each calling `Date.now()` during
   * one render produce three different nows. It also makes every one of these
   * rules testable without faking a clock.
   */
  now: number;
  /** Open the note a row is about. Rows about folders do not call it. */
  onOpen: (path: string) => void;
  /** What to say when there is nothing. Never an empty box — see `emptyLine`. */
  empty: string;
}) {
  const styles = useThemedStyles(sheet);
  // The newest fifty, as the list always drew: the hook now reads the whole file for Notes' dates.
  const drawn = rows(entries.slice(0, LIST_LINES), seenAt, now);

  if (!entries.length) {
    return (
      <View style={styles.empty}>
        <Text variant="hint" style={styles.emptyText}>
          {empty}
        </Text>
      </View>
    );
  }

  // The first label sits at the top with no room above it; a day straight under "Earlier" reads as its sub-head.
  const labelGap = (index: number) => (index === 0 ? styles.firstLabel : drawn[index - 1]?.kind === "unread" ? styles.underLabel : null);
  return (
    <View style={styles.list}>
      {drawn.map((row, index) => {
        if (row.kind === "day") {
          // A day already named above "Earlier" isn't named twice: its older rows sit straight under "Earlier".
          if (drawn[index - 1]?.kind === "unread" && drawn.slice(0, index).some((before) => before.kind === "day" && before.label === row.label)) return null;
          return (
            <Text key={`day-${row.label}-${index}`} variant="eyebrow" style={[styles.dayLabel, labelGap(index)]}>
              {row.label}
            </Text>
          );
        }
        if (row.kind === "unread") {
          return (
            <Text key={`unread-${index}`} variant="eyebrow" style={[styles.dayLabel, labelGap(index)]} testID="activity-earlier">
              {row.label}
            </Text>
          );
        }
        const entry = row.entry;
        const { title, meta } = rowText(entry);
        const target = targetOf(entry);
        const when = relativeWhen(entry.at, now);
        return (
          <PressRow
            key={`entry-${entry.at}-${index}`}
            accessibilityLabel={
              target === null ? title : `${title}. Open ${target}`
            }
            // A row about a folder move opens nothing, and says so by not
            // being a button: an affordance that does nothing is worse than
            // none, and `role` is what a screen reader reads.
            role={target === null ? "link" : "button"}
            onPress={target === null ? undefined : () => onOpen(target)}
            radius={radii.sm}
            style={styles.row}
            hoverStyle={styles.rowHover}
          >
            <View style={styles.mark}>
              <Icon name={MARKS[markFor(entry)]} size={14} color={styles.markInk.color} />
            </View>
            <View style={styles.body}>
              <Text variant="tree" numberOfLines={2} style={styles.title}>
                {title}
              </Text>
              <Text variant="meta" numberOfLines={1} style={styles.meta}>
                {meta}
              </Text>
            </View>
            <Text variant="meta" numberOfLines={1} style={styles.when}>
              {when}
            </Text>
          </PressRow>
        );
      })}
    </View>
  );
}

const sheet = (colors: Colors) =>
  StyleSheet.create({
    /** The rows are flat: a hairline between them, no card and no shadow. */
    list: { paddingVertical: space.x1 },
    row: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: space.x3,
      paddingVertical: 9,
      paddingHorizontal: space.x3,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.line,
    },
    rowHover: { backgroundColor: colors.rowSelected },
    mark: { width: 16, paddingTop: 2 },
    markInk: { color: colors.muted },
    body: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
    title: { color: colors.text },
    meta: { color: colors.muted },
    /*
      `flexShrink: 0` because it is four characters that must not wrap: at 240pt
      the column gave "4 min" two lines and the row grew to fit them. Seen in a
      browser, invisible to jsdom, which lays nothing out.
    */
    when: { color: colors.muted, paddingTop: 2, flexShrink: 0, textAlign: "right" },
    /*
      A group label is the words, sentence case, with room above and a little
      below — no rule beside it and no colour (rules.md, the mock's `.grp`).
      `textTransform` and `letterSpacing` are overridden because the eyebrow
      variant is uppercase on this base.
    */
    dayLabel: {
      color: colors.muted,
      fontSize: pointerType.meta,
      fontWeight: "600",
      textTransform: "none",
      letterSpacing: 0,
      paddingHorizontal: space.x3,
      paddingTop: 32,
      paddingBottom: 6,
    },
    firstLabel: { paddingTop: space.x2 },
    underLabel: { paddingTop: space.x1 },
    empty: { padding: space.x4 },
    emptyText: { color: colors.muted },
  });

/** How many of the newest lines the list draws. */
const LIST_LINES = 50;
