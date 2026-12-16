import { useMemo, type ReactNode } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { Path, Rect, Svg } from "react-native-svg";
import { Card } from "../../design/components/Card";
import { PressRow } from "../../design/components/PressRow";
import { SideScroll } from "../../design/components/SideScroll";
import { StatusWords } from "../../design/components/StatusWords";
import { Text } from "../../design/components/Text";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import { layout, radii, space } from "../../design/tokens";
import { botCounts, bottleneckLine, castBottleneck, castOffice, mailPairs, rateFigure, seatsWaiting, type Cast, type CastMember } from "./officeCast";
import { officeArt } from "../../design/tokens/officeColors";
import { OfficeAvatar, OfficeFloor } from "./OfficeFloor";
import type { OfficeSelection, OrgLiveSnapshot } from "./officeModel";

/** On a phone the floor keeps the mockup's own size and scrolls sideways (guide call 4 A): shrunk, its words are unreadable. */
const FLOOR_MIN_W = 1120;
/** The side column's width beside the floor, as the mockup sets it. */
const SIDE_W = 392;

/**
 * The office page, laid out as the approved mockup (Dev2's Supa HQ mockup, Dec 16, 2026: "make sure it looks like the
 * mock"): the floor on the left, the org's cards on the right, the legend and the bottleneck card along the bottom.
 *
 * - The floor (`OfficeFloor`) is the mockup's canvas on the web, one figure per holder (`officeCast.ts`).
 * - The cards: the org now (its clock and how it is read), bots online, paused, offline and not started, and the
 *   seats with most waiting. A row opens its holder, as a figure does.
 * - The bottleneck card names the bot with most waiting, its figure, and how many it gets done an hour.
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

  return (
    <View style={styles.page} testID={testID}>
      <View style={[styles.main, narrow && styles.mainNarrow]}>
        <View style={[styles.floorBox, narrow && styles.floorNarrow]}>
          {narrow ? (
            <SideScroll testID={`${testID}-scroll`}>
              <View style={{ width: FLOOR_MIN_W }}>{floor}</View>
            </SideScroll>
          ) : (
            floor
          )}
        </View>
        <View style={[styles.side, narrow && styles.sideNarrow]}>
          <Card style={styles.card} testID={`${testID}-now`}>
            <Text variant="listGroup">{heading.label}</Text>
            <Text variant="paneTitle">{heading.clock}</Text>
            <Text variant="check">{heading.line}</Text>
          </Card>
          <Card style={StyleSheet.flatten([styles.card, styles.grid])} testID={`${testID}-counts`}>
            <Fact words="Bots online" value={counts.online} />
            <Fact words="Paused" value={counts.paused} />
            <Fact words="Offline" value={counts.offline} />
            <Fact words="Not started" value={counts.never} />
          </Card>
          <Card style={styles.card} testID={`${testID}-seats`}>
            <Text variant="rowTitle">Open obligations by seat</Text>
            <View style={styles.tableHead}>
              <Text variant="listGroup" style={styles.colSeat}>
                Seat
              </Text>
              <Text variant="listGroup" style={styles.colHolder}>
                Holder
              </Text>
              <Text variant="listGroup" style={styles.colCount}>
                Waiting
              </Text>
            </View>
            {waiting.length === 0 ? (
              <Text variant="check">Nothing is waiting on any seat right now.</Text>
            ) : (
              waiting.map((row, n) => (
                <PressRow
                  key={row.holder.id}
                  onPress={() => pick(row.holder)}
                  selected={selectedId === row.holder.id}
                  accessibilityLabel={`${row.seat.title ?? row.seat.id}, ${row.holder.name}: ${row.waiting} waiting`}
                  style={[styles.tableRow, n === waiting.length - 1 && styles.lastRow]}
                  testID={`${testID}-seat-${row.seat.id}`}
                >
                  <Text variant="check" style={[styles.colSeat, styles.ink]} numberOfLines={1}>
                    {seatWords(row.seat.title ?? row.seat.id)}
                  </Text>
                  <Text variant="check" style={styles.colHolder} numberOfLines={1}>
                    {row.holder.name}
                  </Text>
                  <Text variant="check" style={[styles.colCount, styles.ink, styles.figures]}>
                    {row.waiting}
                  </Text>
                </PressRow>
              ))
            )}
            <Text variant="meta" style={styles.soft}>
              {footnote(cast)}
            </Text>
          </Card>
          {cast.overflow.length > 0 ? (
            <Card style={styles.card} testID={`${testID}-overflow`}>
              <Text variant="listGroup">{cast.overflow.length === 1 ? "One more, not on the floor" : `${cast.overflow.length} more, not on the floor`}</Text>
              {cast.overflow.map((m) => (
                <PressRow key={m.id} onPress={() => pick(m)} accessibilityLabel={m.name} style={styles.tableRow}>
                  <Text variant="check" style={styles.ink} numberOfLines={1}>
                    {m.name}
                  </Text>
                </PressRow>
              ))}
            </Card>
          ) : null}
        </View>
      </View>
      <View style={[styles.bottom, narrow && styles.bottomNarrow]}>
        <View style={styles.legend} testID={`${testID}-legend`}>
          <Legend mark={<EnvelopeMark />} words="Mail between seats" />
          <Legend mark={<LoadMark />} words="Working and waiting" />
          <Legend mark={<TexMark />} words="Tex texts the people" />
        </View>
        <Bottleneck stuck={stuck} onPick={pick} narrow={narrow} testID={`${testID}-bottleneck`} />
      </View>
    </View>
  );
}

/** A seat's title as the table writes it: "Exec assistant to @ada", as the mockup shortens it. */
export function seatWords(title: string): string {
  return title.replace(/^Executive assistant\b/i, "Exec assistant");
}

/** "Mail goes to seats …", and who holds more than one. */
function footnote(cast: Cast): string {
  const doubled = [...cast.members, ...cast.overflow].filter((m) => m.seats.length > 1);
  const also = doubled.map((m) => `${m.name} also holds ${m.seats.slice(1).map((s) => s.title ?? s.id).join(" and ")}`);
  return ["Counts are per holder: the asks waiting in a bot's mail, or its seats' open obligations, whichever is more.", ...also.map((line) => `${line}.`)].join(" ");
}

function Fact({ words, value }: { words: string; value: number }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.fact}>
      <Text variant="check">{words}</Text>
      <Text variant="rowTitle" style={styles.figures}>
        {value}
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
 * bottleneck"): the bot with most waiting, its figure, its waiting count, and how many it gets done an hour.
 */
function Bottleneck({ stuck, onPick, narrow, testID }: { stuck: ReturnType<typeof castBottleneck>; onPick: (m: CastMember) => void; narrow: boolean; testID: string }) {
  const styles = useThemedStyles(makeStyles);
  const body =
    stuck === null ? (
      <View style={styles.bnWords}>
        <View style={styles.bnHead}>
          <Text variant="listGroup">Bottleneck now</Text>
          <Text variant="rowTitle">Nobody</Text>
        </View>
        <Text variant="meta" style={styles.soft} numberOfLines={1}>
          Nothing is waiting on any bot right now.
        </Text>
      </View>
    ) : (
      <>
        <View style={styles.avatar}>
          <OfficeAvatar member={stuck.member} />
        </View>
        <View style={styles.bnWords}>
          <View style={styles.bnHead}>
            <Text variant="listGroup">Bottleneck now</Text>
            <StatusWords tone="blocked" variant="rowTitle">
              {stuck.member.name}
            </StatusWords>
          </View>
          <Text variant="meta" style={styles.soft} numberOfLines={narrow ? 2 : 1}>
            {bottleneckLine(stuck)}
          </Text>
        </View>
        <View style={styles.bnFigures}>
          <View style={styles.bnFigure}>
            <Text variant="paneTitle" style={[styles.figures, styles.hot]}>
              {stuck.member.waiting}
            </Text>
            <Text variant="meta">waiting</Text>
          </View>
          <View style={styles.bnFigure}>
            <Text variant="paneTitle" style={styles.figures}>
              {rateFigure(stuck.perHour)}
            </Text>
            <Text variant="meta">done an hour, last week</Text>
          </View>
        </View>
      </>
    );
  if (stuck === null)
    return (
      <View style={[styles.bn, narrow && styles.bnNarrow]} testID={testID} accessibilityRole="summary">
        {body}
      </View>
    );
  return (
    <PressRow
      onPress={() => onPick(stuck.member)}
      accessibilityLabel={`Bottleneck now: ${stuck.member.name}, ${stuck.member.waiting} waiting. ${bottleneckLine(stuck)}`}
      style={[styles.bn, narrow && styles.bnNarrow]}
      radius={radii.card}
      testID={testID}
    >
      {body}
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
    page: { gap: space.x4, maxWidth: 1120 + space.x6 + SIDE_W },
    main: { flexDirection: "row", gap: space.x6, alignItems: "flex-start" },
    mainNarrow: { flexDirection: "column", alignItems: "stretch" },
    floorBox: {
      flex: 1,
      minWidth: 0,
      maxWidth: 1120,
      borderRadius: radii.card,
      borderWidth: 1,
      borderColor: colors.line,
      overflow: "hidden",
      backgroundColor: colors.surface2,
    },
    floorNarrow: { maxWidth: undefined },
    side: { width: SIDE_W, gap: space.x2 },
    sideNarrow: { width: "100%" },
    card: { backgroundColor: colors.surface2, borderColor: colors.line, paddingVertical: space.x3, paddingHorizontal: space.x4, gap: space.x1 },
    grid: { flexDirection: "row", flexWrap: "wrap", columnGap: space.x6, rowGap: space.x1 },
    fact: { width: "45%", flexGrow: 1, flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" },
    tableHead: { flexDirection: "row", paddingVertical: space.x1, borderBottomWidth: 1, borderBottomColor: colors.line },
    tableRow: { flexDirection: "row", alignItems: "baseline", paddingVertical: space.x1, borderBottomWidth: 1, borderBottomColor: colors.line },
    lastRow: { borderBottomWidth: 0 },
    colSeat: { width: "50%", paddingRight: space.x2 },
    colHolder: { width: "32%", paddingRight: space.x2 },
    colCount: { width: "18%", textAlign: "right" },
    ink: { color: colors.text },
    soft: { color: colors.text2 },
    hot: { color: colors.critText },
    figures: { fontVariant: ["tabular-nums"] },
    bottom: { flexDirection: "row", alignItems: "center", gap: space.x8, minHeight: 64 },
    bottomNarrow: { flexDirection: "column", alignItems: "stretch", gap: space.x3 },
    legend: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space.x8, rowGap: space.x2 },
    legendItem: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    bn: {
      marginLeft: "auto",
      width: 620,
      minHeight: 64,
      flexDirection: "row",
      alignItems: "center",
      gap: space.x3,
      paddingVertical: space.x2,
      paddingLeft: space.x2,
      paddingRight: space.x4,
      backgroundColor: colors.surface2,
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: radii.card,
    },
    bnNarrow: { marginLeft: 0, width: "100%" },
    // The figure is office art, which stays light in both schemes: its tile is the art's paper.
    avatar: { width: 48, height: 48, borderRadius: radii.sm, backgroundColor: officeArt.bubble, overflow: "hidden" },
    bnWords: { flex: 1, minWidth: 0, gap: 2 },
    bnHead: { flexDirection: "row", alignItems: "baseline", gap: space.x2 },
    bnFigures: { flexDirection: "row", gap: space.x6 },
    bnFigure: { alignItems: "flex-end" },
  });
