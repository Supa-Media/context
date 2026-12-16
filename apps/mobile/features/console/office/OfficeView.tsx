import { useMemo, type ReactNode } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { Path, Rect, Svg } from "react-native-svg";
import { PressRow } from "../../design/components/PressRow";
import { SideScroll } from "../../design/components/SideScroll";
import { StatusWords } from "../../design/components/StatusWords";
import { Text } from "../../design/components/Text";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import { layout, radii, space } from "../../design/tokens";
import { botCounts, bottleneckLine, castBottleneck, castOffice, mailPairs, rateFigure, seatsWaiting, type Cast, type CastMember } from "./officeCast";
import { officeArt } from "../../design/tokens/officeColors";
import { OfficeFloor } from "./OfficeFloor";
import type { OfficeSelection, OrgLiveSnapshot } from "./officeModel";

/** On a phone the floor keeps the mockup's own size and scrolls sideways (guide call 4 A): shrunk, its words are unreadable. */
const FLOOR_MIN_W = 1120;
/** The floor's width to height, as the canvas draws it. */
const FLOOR_RATIO = 1120 / 680;
/** The page's head, switches and strip above the floor, and the margin under it. */
const PAGE_CHROME = 300;
/** Never narrower than this beside the window's height: its words get too small. */
const FLOOR_FIT_MIN = 640;
/** Rows of "Most waiting" over the floor's empty corner. */
const MOST_WAITING = 3;

/**
 * The office page on one screen (Dev2's side panel mock, Dec 16, 2026: "compact things so I don't have to scroll"):
 *
 * - A strip on top: the clock, bots online, paused, offline and not started, the asks waiting, and the bottleneck (the
 *   bot with most waiting, under the red highlighter, and how many it gets done an hour).
 * - The floor (`OfficeFloor`), the mockup's canvas on the web, one figure per holder (`officeCast.ts`), sized to the
 *   window's height, with "Most waiting" over its empty top corner and the legend over its bottom one. A row opens its
 *   holder, as a figure does.
 *
 * People are named by their `@handle` (`people`, from the workspace's members), never their account id.
 */
export function OfficeView({
  snapshot,
  people,
  place,
  heading,
  selected = null,
  onSelect,
  card = null,
  testID = "office",
}: {
  snapshot: OrgLiveSnapshot;
  /** Account id to `@handle`, from the workspace's members. */
  people: ReadonlyMap<string, string>;
  /** The workspace, for the wall board: its name and `@handle`. */
  place: { name: string; handle: string };
  /** The first card's words: "The real org" and its clock and line, or a replay's. */
  heading: { label: string; clock: string; line: string };
  selected?: OfficeSelection | null;
  onSelect: (selection: OfficeSelection) => void;
  /** A card over the floor (a replayed day's end), or null. */
  card?: { title: string; line: string } | null;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const narrow = useWindowDimensions().width < layout.narrowBreakpoint;
  const cast = useMemo(() => castOffice(snapshot, people), [snapshot, people]);
  const pairs = useMemo(() => mailPairs(snapshot, cast), [snapshot, cast]);
  const stuck = useMemo(() => castBottleneck(cast), [cast]);
  const waiting = useMemo(() => seatsWaiting(cast), [cast]);
  const counts = useMemo(() => botCounts(cast), [cast]);
  const pick = (member: CastMember) => onSelect(member.status === "vacant" ? { kind: "position", id: member.seats[0].id } : { kind: "actor", id: member.id });
  const byId = useMemo(() => new Map([...cast.members, ...cast.overflow].map((m) => [m.id, m] as const)), [cast]);
  const selectedId =
    selected === null ? null : selected.kind === "actor" ? selected.id : (cast.bySeat.get(selected.id) ?? null);
  const board = useMemo(
    () => ({
      title: place.name,
      sub: place.handle,
      heading: "Most waiting",
      lines: waiting.slice(0, 2).map((row) => `${row.holder.name}, ${row.waiting}`),
    }),
    [place.name, place.handle, waiting],
  );

  const floor = (
    <OfficeFloor
      members={cast.members}
      pairs={pairs}
      hour={easternHour(snapshot.at)}
      selected={selectedId}
      onPick={(id) => {
        const member = byId.get(id);
        if (member !== undefined) pick(member);
      }}
      board={board}
      card={card}
      testID={`${testID}-floor`}
    />
  );

  // One screen (Dev2, Dec 16: "it should just be a one pager"): the floor is sized to the window's height, so the
  // strip, the floor and its overlays all show without scrolling.
  const { height } = useWindowDimensions();
  const fit = Math.max(FLOOR_FIT_MIN, Math.round((height - PAGE_CHROME) * FLOOR_RATIO));
  const total = waiting.reduce((sum, row) => sum + row.waiting, 0);

  return (
    <View style={[styles.page, !narrow && { maxWidth: Math.min(FLOOR_MIN_W, fit) }]} testID={testID}>
      <View style={styles.strip} accessibilityRole="summary" accessibilityLabel={`${heading.label}, ${heading.clock}`} testID={`${testID}-strip`}>
        <Figure value={heading.clock} words={heading.label === "The real org" ? "live" : heading.label} testID={`${testID}-now`} />
        <Figure value={counts.online} words="bots online" />
        <Figure value={counts.paused} words="paused" />
        <Figure value={counts.offline} words="offline" />
        {counts.never > 0 ? <Figure value={counts.never} words="not started" /> : null}
        <Figure value={total} words="asks waiting" />
        <Bottleneck stuck={stuck} onPick={pick} testID={`${testID}-bottleneck`} />
      </View>
      <View style={[styles.floorBox, narrow ? styles.floorNarrow : { maxWidth: Math.min(FLOOR_MIN_W, fit) }]}>
        {narrow ? (
          <SideScroll testID={`${testID}-scroll`}>
            <View style={{ width: FLOOR_MIN_W }}>{floor}</View>
          </SideScroll>
        ) : (
          floor
        )}
        {waiting.length > 0 ? (
          <View style={[styles.over, styles.overTop]} testID={`${testID}-seats`}>
            <Text variant="listGroup">Most waiting</Text>
            {waiting.slice(0, MOST_WAITING).map((row) => (
              <PressRow
                key={row.holder.id}
                onPress={() => pick(row.holder)}
                selected={selectedId === row.holder.id}
                accessibilityLabel={`${seatWords(row.seat.title ?? row.seat.id)}, ${row.holder.name}: ${row.waiting} waiting`}
                style={styles.overRow}
                testID={`${testID}-seat-${row.seat.id}`}
              >
                <Text variant="meta" style={[styles.grow, styles.ink]} numberOfLines={1}>
                  {row.holder.name}
                </Text>
                <Text variant="meta" style={[styles.ink, styles.figures]}>
                  {row.waiting}
                </Text>
              </PressRow>
            ))}
          </View>
        ) : null}
        {narrow ? null : (
          <View style={[styles.over, styles.overBottom]} testID={`${testID}-legend`}>
            <Legend mark={<EnvelopeMark />} words="Mail between seats" />
            <Legend mark={<LoadMark />} words="Working and waiting" />
            <Legend mark={<TexMark />} words="Tex texts the people" />
          </View>
        )}
      </View>
      {cast.overflow.length > 0 ? (
        <View style={styles.overflow} testID={`${testID}-overflow`}>
          <Text variant="meta" style={styles.soft}>
            {cast.overflow.length === 1 ? "One more, not on the floor:" : `${cast.overflow.length} more, not on the floor:`}
          </Text>
          {cast.overflow.map((m) => (
            <PressRow key={m.id} onPress={() => pick(m)} accessibilityLabel={m.name} style={styles.overflowName}>
              <Text variant="meta" style={styles.ink}>
                {m.name}
              </Text>
            </PressRow>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** A seat's title as the table writes it: "Exec assistant to @ada", as the mockup shortens it. */
export function seatWords(title: string): string {
  return title.replace(/^Executive assistant\b/i, "Exec assistant");
}

/** One figure on the strip: the number, then what it counts. */
function Figure({ value, words, testID }: { value: number | string; words: string; testID?: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.figure} {...(testID === undefined ? {} : { testID })}>
      <Text variant="rowTitle" style={styles.figures}>
        {value}
      </Text>
      <Text variant="meta" style={styles.soft}>
        {words}
      </Text>
    </View>
  );
}

function Legend({ mark, words }: { mark: ReactNode; words: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.legendItem}>
      {mark}
      <Text variant="meta" style={styles.soft}>
        {words}
      </Text>
    </View>
  );
}

function EnvelopeMark() {
  const colors = useColors();
  return (
    <Svg width={16} height={12} viewBox="0 0 16 12" aria-hidden>
      <Rect x={0.5} y={0.5} width={15} height={11} rx={1} fill={colors.surface} stroke={colors.muted} />
      <Path d="M1 1l7 6 7-6" fill="none" stroke={colors.muted} />
    </Svg>
  );
}

function LoadMark() {
  const colors = useColors();
  return (
    <Svg width={20} height={12} viewBox="0 0 20 12" aria-hidden>
      <Rect x={0} y={2} width={8} height={8} rx={1} fill={colors.ok} />
      <Rect x={11} y={2} width={8} height={8} rx={1} fill={colors.warn} />
    </Svg>
  );
}

function TexMark() {
  const colors = useColors();
  return (
    <Svg width={16} height={14} viewBox="0 0 16 14" aria-hidden>
      <Path d="M1 1h14v9H6l-4 3v-3H1z" fill={colors.surface} stroke={colors.accent} strokeWidth={1.5} strokeLinejoin="round" />
    </Svg>
  );
}

/**
 * The bottleneck now (Dev2, Dec 16: "use this empty space at the bottom to shame the low performer, or the
 * bottleneck"), on the strip: the bot with most waiting, under the red highlighter, and how many it gets done an hour.
 * A press opens it, as its figure does.
 */
function Bottleneck({ stuck, onPick, testID }: { stuck: ReturnType<typeof castBottleneck>; onPick: (m: CastMember) => void; testID: string }) {
  const styles = useThemedStyles(makeStyles);
  if (stuck === null)
    return (
      <View style={styles.figure} testID={testID}>
        <Text variant="meta" style={styles.soft}>
          Bottleneck
        </Text>
        <Text variant="rowTitle">Nobody</Text>
      </View>
    );
  return (
    <PressRow
      onPress={() => onPick(stuck.member)}
      accessibilityLabel={`Bottleneck now: ${stuck.member.name}, ${stuck.member.waiting} waiting. ${bottleneckLine(stuck)}`}
      style={styles.figure}
      testID={testID}
    >
      <Text variant="meta" style={styles.soft}>
        Bottleneck
      </Text>
      <StatusWords tone="blocked" variant="rowTitle">
        {`${stuck.member.name}, ${stuck.member.waiting}`}
      </StatusWords>
      <Text variant="meta" style={styles.soft}>
        {`${rateFigure(stuck.perHour)} done an hour`}
      </Text>
    </PressRow>
  );
}

/** Hours into the day in New York, where the company keeps its hours. */
export function easternHour(at: number): number {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(new Date(at));
    const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 12);
    const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
    return (hour % 24) + minute / 60;
  } catch {
    return 12;
  }
}

/** "9:41 AM", Eastern. */
export function easternClock(at: number): string {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" }).format(new Date(at));
  } catch {
    return "";
  }
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    page: { gap: space.x3 },
    strip: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "baseline",
      columnGap: space.x6,
      rowGap: space.x2,
      paddingVertical: space.x2,
      paddingHorizontal: space.x4,
      backgroundColor: colors.surface2,
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: radii.card,
    },
    figure: { flexDirection: "row", alignItems: "baseline", gap: space.x2 },
    floorBox: {
      width: "100%",
      maxWidth: FLOOR_MIN_W,
      borderRadius: radii.card,
      borderWidth: 1,
      borderColor: colors.line,
      overflow: "hidden",
      backgroundColor: colors.surface2,
    },
    floorNarrow: { maxWidth: undefined },
    // Over the floor's empty corners, on the art's own paper so they read as part of the room.
    over: {
      position: "absolute",
      backgroundColor: officeArt.bubble,
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: radii.card,
      paddingVertical: space.x2,
      paddingHorizontal: space.x3,
    },
    overTop: { top: space.x2, left: space.x2, width: 168, gap: 2 },
    overBottom: { bottom: space.x2, left: space.x2, flexDirection: "row", flexWrap: "wrap", columnGap: space.x4, rowGap: space.x1, paddingVertical: space.x1 },
    overRow: { flexDirection: "row", alignItems: "baseline", gap: space.x2, paddingVertical: 2 },
    overflow: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", columnGap: space.x3 },
    overflowName: { paddingVertical: space.x1 },
    grow: { flex: 1, minWidth: 0 },
    legendItem: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    ink: { color: colors.text },
    soft: { color: colors.text2 },
    figures: { fontVariant: ["tabular-nums"] },
  });
