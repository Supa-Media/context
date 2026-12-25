import { View, StyleSheet } from "react-native";
import type { IconName } from "../../design/components/Icon";
import { GroupHeading, ListGroup, ListRow } from "../../design/components/ListRow";
import { Text } from "../../design/components/Text";
import { space } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import {
  markFor,
  relativeWhen,
  rowText,
  rows,
  targetOf,
  type ActivityEntry,
  type ActivityMark,
  type ActivityRow,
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

  return (
    <View style={styles.list}>
      {sections(drawn).map(({ labels, entries: listed }, at) => (
        <View key={`${labels[0]?.label ?? ""}-${at}`} style={at === 0 ? null : styles.next}>
          {labels.map((label) => (
            <GroupHeading key={label.label} testID={label.kind === "unread" ? "activity-earlier" : undefined}>
              {label.label}
            </GroupHeading>
          ))}
          <ListGroup>
            {listed.map((entry, index) => {
              const { title, meta } = rowText(entry);
              const target = targetOf(entry);
              return (
                <ListRow
                  key={`entry-${entry.at}-${index}`}
                  icon={MARKS[markFor(entry)]}
                  title={title}
                  sub={meta}
                  side={relativeWhen(entry.at, now)}
                  label={target === null ? title : `${title}. Open ${target}`}
                  // A row about a folder move opens nothing, so it is not a button.
                  onPress={target === null ? undefined : () => onOpen(target)}
                />
              );
            })}
          </ListGroup>
        </View>
      ))}
    </View>
  );
}

type Label = Exclude<ActivityRow, { kind: "entry" }>;

/** The rows under each label. A day already named above "Earlier" isn't named twice: its older rows sit straight under "Earlier". */
export function sections(drawn: readonly ActivityRow[]): { labels: Label[]; entries: ActivityEntry[] }[] {
  const out: { labels: Label[]; entries: ActivityEntry[] }[] = [];
  const days = new Set<string>();
  for (const row of drawn) {
    const last = out[out.length - 1];
    if (row.kind === "entry") {
      if (last === undefined) out.push({ labels: [], entries: [row.entry] });
      else last.entries.push(row.entry);
      continue;
    }
    const underEarlier = last !== undefined && last.entries.length === 0;
    if (row.kind === "day" && underEarlier && days.has(row.label)) continue;
    if (row.kind === "day") days.add(row.label);
    if (underEarlier) last.labels.push(row);
    else out.push({ labels: [row], entries: [] });
  }
  return out;
}

const sheet = (colors: Colors) =>
  StyleSheet.create({
    // A row's hover reaches 12 past its words, to the sheet's own edge.
    list: { paddingVertical: space.x2, paddingHorizontal: space.x3 },
    next: { marginTop: space.x6 },
    empty: { padding: space.x4 },
    emptyText: { color: colors.muted },
  });

/** How many of the newest lines the list draws. */
const LIST_LINES = 50;
