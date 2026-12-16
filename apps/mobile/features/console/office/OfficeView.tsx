import { useMemo, type ReactNode } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { Ellipse, G, Path, Polygon, Rect, Svg, Text as SvgText } from "react-native-svg";
import { Card } from "../../design/components/Card";
import { Icon } from "../../design/components/Icon";
import { SideScroll } from "../../design/components/SideScroll";
import { PressRow } from "../../design/components/PressRow";
import { StatusWords } from "../../design/components/StatusWords";
import { Text } from "../../design/components/Text";
import { seedOf, sketchStrokes } from "../../design/components/sketch/sketchGeometry";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import { fonts, layout, pointerType, radii, space } from "../../design/tokens";
import { officeColors as art } from "../../design/tokens/officeColors";
import { boxFaces, depth, floorRect, iso, mailArc, placeTags, points, tagWidth, TILE_H, VIEW_H, VIEW_W, WALL, type Pt } from "./officeGeometry";

/** A name tag's height, and the load meter's width under it. */
const TAG_H = 20;
const METER_W = 44;
import {
  bottleneck,
  GRID,
  holderName,
  loadWords,
  mostLoaded,
  pick,
  planOffice,
  rateWords,
  recentMail,
  ZONES,
  type Desk,
  type OfficeSelection,
  type OfficeVote,
  type OrgLivePosition,
  type OrgLiveSnapshot,
  type Zone,
} from "./officeModel";

/**
 * The live office: the organization drawn as one isometric floor, each
 * position a desk, each holder a figure (Dev2's Supa HQ mockup, Dec 16, 2026,
 * restyled to the UI guide and warmed to Paper).
 *
 * - A desk's meter is its load: the green part working, the amber part
 *   waiting, the words beside it in the list and in what a screen reader
 *   hears ("2 working, 3 waiting").
 * - Mail from the last hour flies as an envelope on an arc between two desks.
 * - Votes sit in the meeting room; idle and paused bots take a break in the
 *   break room; an offline bot stays at a dark desk, its tag on a red swipe.
 * - A press on a desk or a tag opens its position, a press on a figure its
 *   holder (`onSelect`), which the seat settings panel takes as its selection.
 *
 * Built from the guide (sections 1, 2, 3, 7): tokens for every interface
 * value, status as words with a pencil mark (paused: amber underline; offline:
 * red swipe), no pills or dots, Tex blue only for the selected figure. The
 * office art is a picture of a place, so it keeps its own light palette
 * (`officeColors`); its pixel look, dark mode and phone layout are Urkel's
 * calls, and this is the light desktop office until then.
 */
export function OfficeView({
  snapshot,
  votes = [],
  selected = null,
  onSelect,
  testID = "office",
}: {
  snapshot: OrgLiveSnapshot;
  /** Votes open in the meeting room; the live read does not carry them yet. */
  votes?: readonly OfficeVote[];
  /** The position or holder whose panel is open, ringed in Tex blue. */
  selected?: OfficeSelection | null;
  onSelect: (selection: OfficeSelection) => void;
  testID?: string;
}) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  // Under 880 the floor keeps a readable size and scrolls sideways, with the edge fade (guide call 4 A).
  const narrow = useWindowDimensions().width < layout.narrowBreakpoint;
  const plan = useMemo(() => planOffice(snapshot), [snapshot]);
  const loaded = useMemo(() => mostLoaded(snapshot), [snapshot]);
  const stuck = useMemo(() => bottleneck(snapshot), [snapshot]);
  const feed = useMemo(() => recentMail(snapshot), [snapshot]);
  const isSelected = (desk: Desk) =>
    selected !== null &&
    ((selected.kind === "position" && selected.id === desk.position.id) ||
      (selected.kind === "actor" && desk.position.holder !== null && selected.id === desk.position.holder.handle));

  // Everything that stands on the floor, drawn back to front.
  const things: { depth: number; node: ReactNode }[] = [];
  for (const desk of plan.desks) {
    things.push({ depth: depth(desk.at[0], desk.at[1]) + 1, node: <DeskArt key={`d-${desk.position.id}`} desk={desk} onSelect={onSelect} /> });
    if (desk.figure !== null && desk.position.holder !== null) {
      const holder = desk.position.holder;
      things.push({
        depth: depth(desk.figure[0], desk.figure[1]) + 0.01,
        node: (
          <Figure
            key={`f-${desk.position.id}`}
            at={desk.figure}
            handle={holder.handle}
            bot={holder.kind === "bot"}
            lit={desk.presence === "desk"}
            faded={desk.presence === "offline"}
            ring={isSelected(desk) ? colors.accent : null}
            label={`${holderName(holder.handle)}, ${desk.label}`}
            onPress={() => onSelect({ kind: "actor", id: holder.handle })}
          />
        ),
      });
    }
  }
  for (const piece of FURNITURE) things.push({ depth: piece.depth, node: piece.draw(piece.key) });
  things.sort((a, b) => a.depth - b.depth);

  // Every tag on the floor, then moved apart so none covers another.
  const wanted: {
    key: string;
    words: string;
    x: number;
    y: number;
    tone: Desk["tone"];
    bold: boolean;
    obligations: OrgLivePosition["obligations"] | null;
    onPress?: () => void;
    testID: string;
  }[] = [];
  votes.slice(0, 3).forEach((vote, index) => {
    const [x, y] = iso(9, 2.4, 40);
    wanted.push({ key: `v-${vote.id}`, words: `Vote on ${vote.subject}: ${vote.yes} of ${vote.needed}`, x, y: y - index * 24, tone: "paused", bold: false, obligations: null, testID: "office-vote" });
  });
  for (const desk of plan.desks) {
    const anchor = desk.figure ?? [desk.at[0] + 0.5, desk.at[1] + 1.35];
    const [x, y] = iso(anchor[0], anchor[1]);
    const owes = desk.position.obligations.working + desk.position.obligations.waiting > 0;
    wanted.push({
      key: `t-${desk.position.id}`,
      words: desk.tag,
      x,
      y: y + 4,
      tone: desk.tone,
      bold: isSelected(desk),
      obligations: desk.presence === "empty" && !owes ? null : desk.position.obligations,
      onPress: () => onSelect({ kind: "position", id: desk.position.id }),
      testID: `office-tag-${desk.position.id}`,
    });
  }
  const tops = placeTags(wanted.map((t) => ({ key: t.key, x: t.x, y: t.y, w: Math.max(tagWidth(t.words, t.bold), METER_W), h: t.obligations === null ? TAG_H : TAG_H + 7 })));
  const tags = wanted.map((t) => ({ ...t, top: tops.get(t.key) ?? t.y }));

  return (
    <View style={styles.wrap} testID={testID}>
      <View style={styles.main}>
        {narrow ? (
          <SideScroll testID={`${testID}-scroll`}>
      <View style={[styles.floor, narrow && styles.floorNarrow]}>
        <Svg
          width="100%"
          height="100%"
          viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
          accessibilityLabel={`The office: ${plan.desks.length} desks, ${plan.mail.length} mails in the last hour. Press a desk to open its seat.`}
          testID={`${testID}-floor`}
        >
          <Room />
          {things.map((thing) => thing.node)}
          {plan.mail.map((flight) => {
            const arc = mailArc(flight.from, flight.to);
            return (
              <G key={flight.key} testID="office-mail">
                <Path d={arc.d} fill="none" stroke={art.mailPath} strokeWidth={1} strokeDasharray="3 4" />
                <Envelope at={arc.mid} />
              </G>
            );
          })}
          {tags.map((tag) => (
            <G key={tag.key} {...(tag.onPress === undefined ? {} : { onPress: tag.onPress })} testID={tag.testID}>
              <Tag words={tag.words} x={tag.x} y={tag.top} tone={tag.tone} bold={tag.bold} colors={colors} />
              {tag.obligations === null ? null : <Meter x={tag.x} y={tag.top + TAG_H + 3} obligations={tag.obligations} colors={colors} />}
            </G>
          ))}
        </Svg>
      </View>
          </SideScroll>
        ) : (
      <View style={[styles.floor, narrow && styles.floorNarrow]}>
        <Svg
          width="100%"
          height="100%"
          viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
          accessibilityLabel={`The office: ${plan.desks.length} desks, ${plan.mail.length} mails in the last hour. Press a desk to open its seat.`}
          testID={`${testID}-floor`}
        >
          <Room />
          {things.map((thing) => thing.node)}
          {plan.mail.map((flight) => {
            const arc = mailArc(flight.from, flight.to);
            return (
              <G key={flight.key} testID="office-mail">
                <Path d={arc.d} fill="none" stroke={art.mailPath} strokeWidth={1} strokeDasharray="3 4" />
                <Envelope at={arc.mid} />
              </G>
            );
          })}
          {tags.map((tag) => (
            <G key={tag.key} {...(tag.onPress === undefined ? {} : { onPress: tag.onPress })} testID={tag.testID}>
              <Tag words={tag.words} x={tag.x} y={tag.top} tone={tag.tone} bold={tag.bold} colors={colors} />
              {tag.obligations === null ? null : <Meter x={tag.x} y={tag.top + TAG_H + 3} obligations={tag.obligations} colors={colors} />}
            </G>
          ))}
        </Svg>
      </View>
        )}
        <View style={styles.legend} testID={`${testID}-legend`}>
          <View style={styles.legendItem}>
            <Icon name="mail" size={16} color={colors.muted} />
            <Text variant="meta" style={styles.quiet}>
              Mail between seats, last hour
            </Text>
          </View>
          <StatusWords tone="ok">Working</StatusWords>
          <StatusWords tone="waiting">Waiting</StatusWords>
          <StatusWords tone="blocked">Offline</StatusWords>
          <Text variant="meta" style={styles.quiet}>
            Break room: idle or paused
          </Text>
        </View>
      </View>
      <View style={styles.side}>
        {stuck === null ? null : <BottleneckCard stuck={stuck} onSelect={onSelect} />}
        <Text variant="sectionHead" style={stuck === null ? undefined : styles.gap}>
          Most loaded
        </Text>
        {loaded.length === 0 ? (
          <Text variant="meta" style={styles.quiet}>
            Nothing owed right now.
          </Text>
        ) : (
          loaded.map((position) => <SeatRow key={position.id} position={position} onSelect={onSelect} />)
        )}
        <Text variant="sectionHead" style={styles.gap}>
          Recent mail
        </Text>
        {feed.length === 0 ? (
          <Text variant="meta" style={styles.quiet}>
            No mail today.
          </Text>
        ) : (
          feed.map((line) => (
            <View key={line.key} style={styles.feedLine} testID="office-feed-line">
              <Text variant="meta" numberOfLines={1} style={styles.feedWords}>
                {line.words}
              </Text>
              <Text variant="meta" style={styles.quiet}>
                {line.ago}
              </Text>
            </View>
          ))
        )}
        {plan.overflow.length > 0 ? (
          <>
            <Text variant="sectionHead" style={styles.gap}>
              {plan.overflow.length === 1 ? "One seat not on the floor" : `${plan.overflow.length} seats not on the floor`}
            </Text>
            {plan.overflow.map((position) => (
              <SeatRow key={position.id} position={position} onSelect={onSelect} />
            ))}
          </>
        ) : null}
      </View>
    </View>
  );
}

/**
 * The bottleneck, named (Dev2, Dec 16: "shame the low performer, or the bottleneck"): the held seat with the
 * most waiting, its holder's figure, the waiting count as waiting words (amber underline) and how many it closes
 * an hour. A press opens its seat.
 */
function BottleneckCard({ stuck, onSelect }: { stuck: NonNullable<ReturnType<typeof bottleneck>>; onSelect: (selection: OfficeSelection) => void }) {
  const styles = useThemedStyles(makeStyles);
  const { position, waiting, perHour } = stuck;
  const holder = position.holder!;
  const name = holderName(holder.handle);
  const seat = position.title ?? position.id;
  const rate = rateWords(perHour);
  return (
    <PressRow
      onPress={() => onSelect({ kind: "position", id: position.id })}
      accessibilityLabel={`Bottleneck: ${name}, ${seat}. ${waiting} waiting. ${rate}.`}
      testID="office-bottleneck"
      radius={radii.card}
    >
      <Card style={styles.card}>
        <Text variant="sectionHead">Bottleneck</Text>
        <View style={styles.cardBody}>
          <Svg width={64} height={80} viewBox="-20 -46 40 50" aria-hidden>
            <Ellipse cx={0} cy={0} rx={9} ry={3.5} fill={art.shadow} />
            {holder.kind === "bot" ? <BotBody x={0} y={0} handle={holder.handle} lit /> : <PersonBody x={0} y={0} handle={holder.handle} />}
          </Svg>
          <View style={styles.cardWords}>
            <Text variant="rowTitle" numberOfLines={1}>
              {name}
            </Text>
            <Text variant="meta" numberOfLines={1} style={styles.quiet}>
              {seat}
            </Text>
            <StatusWords tone="waiting">{`${waiting} waiting`}</StatusWords>
            <Text variant="meta" style={styles.quiet}>
              {rate}
            </Text>
          </View>
        </View>
      </Card>
    </PressRow>
  );
}

function SeatRow({ position, onSelect }: { position: OrgLivePosition; onSelect: (selection: OfficeSelection) => void }) {
  const styles = useThemedStyles(makeStyles);
  const who = position.holder === null ? "Vacant" : holderName(position.holder.handle);
  const seat = position.title ?? position.id;
  const words = loadWords(position.obligations);
  return (
    <PressRow
      onPress={() => onSelect({ kind: "position", id: position.id })}
      accessibilityLabel={`${seat}, ${who}: ${words}`}
      style={styles.row}
      testID={`office-row-${position.id}`}
    >
      <Text variant="rowTitle" numberOfLines={1}>
        {who}
      </Text>
      <Text variant="meta" numberOfLines={1} style={styles.quiet}>
        {seat} · {words}
      </Text>
    </PressRow>
  );
}

/** The room itself: two back walls, the floor's zones, the glass and the low dividers. Nothing in it is pressable. */
function Room() {
  const zones = Object.entries(ZONES) as [Zone, readonly [number, number, number, number]][];
  const shades: string[] = [];
  for (let i = 0; i < GRID.w; i++) for (let j = 0; j < GRID.d; j++) if ((i + j) % 2 === 1) shades.push(floorRect(i, j, 1, 1));
  const windows: string[] = [];
  for (let x = 6.5; x < 17.5; x += 1.6) windows.push(points([iso(x, 0, 22), iso(x + 1.1, 0, 22), iso(x + 1.1, 0, 60), iso(x, 0, 60)]));
  return (
    <G>
      <Polygon points={points([iso(0, 0), iso(0, GRID.d), iso(0, GRID.d, WALL), iso(0, 0, WALL)])} fill={art.wallLeft} />
      <Polygon points={points([iso(0, 0), iso(GRID.w, 0), iso(GRID.w, 0, WALL), iso(0, 0, WALL)])} fill={art.wallBack} />
      <Polygon
        points={points([iso(0, GRID.d, WALL), iso(0, 0, WALL), iso(GRID.w, 0, WALL), iso(GRID.w, 0, WALL + 4), iso(0, 0, WALL + 4), iso(0, GRID.d, WALL + 4)])}
        fill={art.wallTop}
      />
      {windows.map((w, k) => (
        <Polygon key={k} points={w} fill={art.window} stroke={art.windowFrame} strokeWidth={2} />
      ))}
      <Polygon points={points([iso(0.8, 0, 24), iso(4.6, 0, 24), iso(4.6, 0, 58), iso(0.8, 0, 58)])} fill={art.boardWall} />
      <Polygon points={points([iso(0, 8.2, 22), iso(0, 11.4, 22), iso(0, 11.4, 56), iso(0, 8.2, 56)])} fill={art.window} stroke={art.windowFrame} strokeWidth={2} />
      {zones.map(([zone, [i0, j0, i1, j1]]) => (
        <Polygon key={zone} points={floorRect(i0, j0, i1 - i0, j1 - j0)} fill={art.floor[zone]} />
      ))}
      <Polygon points={floorRect(0, 5, GRID.w, 1)} fill={art.floor.hall} />
      {shades.map((s, k) => (
        <Polygon key={`s${k}`} points={s} fill={art.tileShade} />
      ))}
      <Polygon points={points([iso(0, GRID.d), iso(GRID.w, GRID.d), iso(GRID.w, GRID.d, -6), iso(0, GRID.d, -6)])} fill={art.plinthLeft} />
      <Polygon points={points([iso(GRID.w, 0), iso(GRID.w, GRID.d), iso(GRID.w, GRID.d, -6), iso(GRID.w, 0, -6)])} fill={art.plinthRight} />
      <FloorWords i={0.4} j={4.7} words="Exec suite" />
      <FloorWords i={6.4} j={4.7} words="Meeting room" />
      <FloorWords i={12.4} j={4.7} words="Break room" />
      <FloorWords i={0.4} j={13.7} words="Engineering" />
      <FloorWords i={6.4} j={13.7} words="Product and growth" />
      <FloorWords i={12.4} j={13.7} words="Operations" />
    </G>
  );
}

/** A zone's name, painted flat on the floor along its front edge. */
function FloorWords({ i, j, words }: { i: number; j: number; words: string }) {
  const [x, y] = iso(i, j);
  // One tile along i is (TILE_W / 2, TILE_H / 2) on screen: the words run along the floor's i edge.
  const k = TILE_H / 22;
  return (
    <SvgText
      transform={`matrix(${k},${k / 2},-${k},${k / 2},${x},${y})`}
      fontSize={pointerType.meta}
      fontWeight="600"
      fill={art.floorWords}
      {...fontProps()}
    >
      {words}
    </SvgText>
  );
}

function Box({ i, j, w, d, h, z = 0, top, left, right }: { i: number; j: number; w: number; d: number; h: number; z?: number; top: string; left: string; right: string }) {
  const faces = boxFaces(i, j, w, d, h, z);
  return (
    <G>
      <Polygon points={faces.left} fill={left} />
      <Polygon points={faces.right} fill={right} />
      <Polygon points={faces.top} fill={top} />
    </G>
  );
}

function DeskArt({ desk, onSelect }: { desk: Desk; onSelect: (selection: OfficeSelection) => void }) {
  const [i, j] = desk.at;
  const dark = desk.presence === "offline";
  const waiting = Math.min(desk.position.obligations.waiting, 5);
  const paper = iso(i + 0.25, j + 0.5, 16);
  return (
    <G onPress={() => onSelect({ kind: "position", id: desk.position.id })} accessibilityLabel={desk.label} testID={`office-desk-${desk.position.id}`}>
      <Box
        i={i}
        j={j}
        w={1}
        d={0.9}
        h={16}
        top={dark ? art.deskDarkTop : art.deskTop}
        left={dark ? art.deskDarkLeft : art.deskLeft}
        right={dark ? art.deskDarkRight : art.deskRight}
      />
      <Box i={i + 0.5} j={j + 0.08} w={0.36} d={0.12} h={14} z={16} top={art.screenBody} left={art.screenBody} right={desk.presence === "desk" ? art.screenOn : art.screenOff} />
      {Array.from({ length: waiting }, (_, k) => (
        <Rect key={k} x={paper[0] - 5} y={paper[1] - 2 - k * 2} width={10} height={2} fill={art.envelope} stroke={art.envelopeEdge} strokeWidth={0.5} />
      ))}
      <Box i={i + 0.3} j={j + 1.05} w={0.4} d={0.35} h={8} top={art.chair} left={art.chair} right={art.chair} />
    </G>
  );
}

function Figure({
  at,
  handle,
  bot,
  lit,
  faded,
  ring,
  label,
  onPress,
}: {
  at: Pt;
  handle: string;
  bot: boolean;
  lit: boolean;
  faded: boolean;
  ring: string | null;
  label: string;
  onPress: () => void;
}) {
  const [cx, cy] = iso(at[0], at[1]);
  const x = Math.round(cx);
  const y = Math.round(cy);
  return (
    <G onPress={onPress} accessibilityLabel={label} opacity={faded ? 0.5 : 1} testID={`office-figure-${holderName(handle)}`}>
      {ring !== null ? <Ellipse cx={x} cy={y} rx={13} ry={6} fill="none" stroke={ring} strokeWidth={2} /> : null}
      <Ellipse cx={x} cy={y} rx={9} ry={3.5} fill={art.shadow} />
      {bot ? <BotBody x={x} y={y} handle={handle} lit={lit} /> : <PersonBody x={x} y={y} handle={handle} />}
    </G>
  );
}

function PersonBody({ x, y, handle }: { x: number; y: number; handle: string }) {
  const shirt = pick(art.shirts, handle);
  const skin = pick(art.skins, `${handle}:skin`);
  const hair = pick(art.hair, `${handle}:hair`);
  return (
    <G>
      <Rect x={x - 5} y={y - 10} width={4} height={10} fill={art.legs} />
      <Rect x={x + 1} y={y - 10} width={4} height={10} fill={art.legs} />
      <Rect x={x - 7} y={y - 24} width={14} height={15} fill={shirt} />
      <Rect x={x - 9} y={y - 22} width={2} height={10} fill={skin} />
      <Rect x={x + 7} y={y - 22} width={2} height={10} fill={skin} />
      <Rect x={x - 6} y={y - 36} width={12} height={12} fill={skin} />
      <Rect x={x - 7} y={y - 38} width={14} height={5} fill={hair} />
      <Rect x={x - 3} y={y - 30} width={2} height={2} fill={art.eye} />
      <Rect x={x + 1} y={y - 30} width={2} height={2} fill={art.eye} />
    </G>
  );
}

function BotBody({ x, y, handle, lit }: { x: number; y: number; handle: string; lit: boolean }) {
  const shell = pick(art.shells, handle);
  const eye = lit ? art.botEyeOn : art.botEyeOff;
  return (
    <G>
      <Rect x={x - 5} y={y - 8} width={4} height={8} fill={art.legs} />
      <Rect x={x + 1} y={y - 8} width={4} height={8} fill={art.legs} />
      <Rect x={x - 7} y={y - 22} width={14} height={14} fill={shell} />
      <Rect x={x - 8} y={y - 37} width={16} height={14} fill={shell} />
      <Rect x={x - 6} y={y - 34} width={12} height={7} fill={art.botFace} />
      <Rect x={x - 4} y={y - 32} width={3} height={3} fill={eye} />
      <Rect x={x + 1} y={y - 32} width={3} height={3} fill={eye} />
      <Rect x={x - 1} y={y - 42} width={2} height={5} fill={art.legs} />
    </G>
  );
}

function Envelope({ at }: { at: Pt }) {
  const [x, y] = at;
  return (
    <G>
      <Rect x={x - 7} y={y - 5} width={14} height={10} fill={art.envelope} stroke={art.envelopeEdge} strokeWidth={0.75} />
      <Path d={`M${x - 7} ${y - 5}L${x} ${y + 1}L${x + 7} ${y - 5}`} fill="none" stroke={art.envelopeLine} strokeWidth={1} />
    </G>
  );
}

/**
 * A name tag on the floor: words on paper, a hairline edge, and the status mark
 * the guide gives the tone (section 2): paused an amber pencil underline,
 * offline a red swipe behind the words, the rest no mark.
 */
function Tag({
  words,
  x,
  y,
  tone,
  bold = false,
  colors,
  testID,
}: {
  words: string;
  x: number;
  y: number;
  tone: Desk["tone"];
  bold?: boolean;
  colors: Colors;
  testID?: string;
}) {
  const w = tagWidth(words, bold);
  const h = TAG_H;
  const left = Math.round(x - w / 2);
  const top = Math.round(y);
  const marks =
    tone === "offline"
      ? sketchStrokes("swipe", w - 8, h - 6, seedOf(`office:${words}`))
      : tone === "paused"
        ? sketchStrokes("statusLine", w - 12, h - 4, seedOf(`office:${words}`))
        : [];
  return (
    <G {...(testID === undefined ? {} : { testID })}>
      <Rect x={left} y={top} width={w} height={h} rx={radii.sm} fill={colors.surface} stroke={colors.line} strokeWidth={1} />
      {marks.map((s, k) =>
        s.pen === "swipe" ? (
          <Path key={k} d={s.d} transform={`translate(${left + 4},${top + 3})`} fill={colors.critSwipe} opacity={s.opacity} />
        ) : (
          <Path
            key={k}
            d={s.d}
            transform={`translate(${left + 6},${top + 1})`}
            fill="none"
            stroke={colors.statusWarn}
            strokeWidth={s.width}
            strokeLinecap="round"
            opacity={s.opacity}
          />
        ),
      )}
      <SvgText
        x={left + 6}
        y={top + 14}
        fontSize={pointerType.meta}
        fontWeight={bold || tone === "paused" || tone === "offline" ? "600" : "400"}
        fill={tone === "quiet" ? colors.muted : colors.text}
        {...fontProps()}
      >
        {words}
      </SvgText>
    </G>
  );
}

/** A desk's load: the green part working, the amber part waiting, out of six or the busiest seat's load. */
function Meter({ x, y, obligations, colors }: { x: number; y: number; obligations: OrgLivePosition["obligations"]; colors: Colors }) {
  const width = METER_W;
  const total = Math.max(6, obligations.working + obligations.waiting);
  const work = (Math.min(obligations.working, total) / total) * width;
  const wait = (Math.min(obligations.waiting, total - Math.min(obligations.working, total)) / total) * width;
  const left = Math.round(x - width / 2);
  return (
    <G>
      <Rect x={left} y={y} width={width} height={4} fill={colors.lineStrong} />
      {work > 0 ? <Rect x={left} y={y} width={work} height={4} fill={colors.ok} /> : null}
      {wait > 0 ? <Rect x={left + work} y={y} width={wait} height={4} fill={colors.statusWarn} /> : null}
    </G>
  );
}

function fontProps(): { fontFamily?: string } {
  return fonts.display === undefined ? {} : { fontFamily: fonts.display };
}

/** The furniture that is not a desk: the meeting table, the break room, the plants. Drawn into the painter's order with the desks. */
const FURNITURE: { key: string; depth: number; draw: (key: string) => ReactNode }[] = [
  {
    key: "glass",
    depth: 6,
    draw: (key) => (
      <G key={key}>
        {[6, 12].map((i) => (
          <G key={i}>
            <Polygon points={points([iso(i, 0), iso(i, 4.4), iso(i, 4.4, 40), iso(i, 0, 40)])} fill={art.glass} />
            <Polygon points={points([iso(i, 0, 40), iso(i, 4.4, 40), iso(i, 4.4, 43), iso(i, 0, 43)])} fill={art.glassTop} />
          </G>
        ))}
      </G>
    ),
  },
  {
    key: "table",
    depth: depth(7.4, 1.8) + 1.5,
    draw: (key) => <Box key={key} i={7.4} j={1.8} w={3} h={12} d={1.4} top={art.table} left={art.tableSide} right={art.tableSide} />,
  },
  ...[
    [7.8, 1.2],
    [9.6, 1.2],
    [7.8, 3.5],
    [9.6, 3.5],
  ].map(([i, j], k) => ({
    key: `seat${k}`,
    depth: depth(i, j) + (j < 2 ? -0.5 : 0.5),
    draw: (key: string) => <Box key={key} i={i} j={j} w={0.45} d={0.35} h={7} top={art.chair} left={art.chair} right={art.chair} />,
  })),
  {
    key: "counter",
    depth: depth(13.2, 0.2) + 2,
    draw: (key) => (
      <G key={key}>
        <Box i={13.2} j={0.2} w={2.8} d={0.6} h={16} top={art.counter} left={art.counterSide} right={art.counterSide} />
        <Box i={13.4} j={0.25} w={0.5} d={0.4} h={14} z={16} top={art.machine} left={art.machine} right={art.machine} />
      </G>
    ),
  },
  {
    key: "sofa",
    depth: depth(16.6, 1.6) + 2,
    draw: (key) => (
      <G key={key}>
        <Box i={16.6} j={1.6} w={0.9} d={2.4} h={8} top={art.sofa} left={art.sofaSide} right={art.sofaSide} />
        <Box i={17.2} j={1.6} w={0.3} d={2.4} h={16} top={art.sofa} left={art.sofaSide} right={art.sofaSide} />
      </G>
    ),
  },
  ...[
    [5.3, 0.3],
    [11.3, 0.3],
    [17.3, 4.3],
    [5.3, 13.2],
    [11.3, 13.2],
    [17.3, 13.2],
  ].map(([i, j], k) => ({
    key: `plant${k}`,
    depth: depth(i, j) + 0.8,
    draw: (key: string) => {
      const [x, y] = iso(i + 0.2, j + 0.2, 10);
      return (
        <G key={key}>
          <Box i={i} j={j} w={0.4} d={0.4} h={10} top={art.pot} left={art.pot} right={art.pot} />
          <Rect x={x - 9} y={y - 16} width={18} height={14} fill={art.leaf} />
          <Rect x={x - 6} y={y - 23} width={12} height={8} fill={art.leafLight} />
        </G>
      );
    },
  })),
];

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    wrap: { flexDirection: "row", flexWrap: "wrap", gap: space.x8, alignItems: "flex-start" },
    main: { flexGrow: 1, flexShrink: 1, flexBasis: 640, minWidth: 0, gap: space.x3 },
    floor: {
      width: "100%",
      maxWidth: VIEW_W * 1.4,
      aspectRatio: VIEW_W / VIEW_H,
      backgroundColor: art.board,
      borderRadius: radii.card,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.line,
      overflow: "hidden",
    },
    side: { width: 260, gap: space.x2 },
    card: { gap: space.x3 },
    cardBody: { flexDirection: "row", gap: space.x3, alignItems: "center" },
    cardWords: { flex: 1, gap: space.x1, alignItems: "flex-start" },
    floorNarrow: { width: VIEW_W },
    legend: { flexDirection: "row", flexWrap: "wrap", gap: space.x4, alignItems: "center" },
    feedLine: { flexDirection: "row", gap: space.x2, paddingHorizontal: space.x2 },
    feedWords: { flex: 1 },
    legendItem: { flexDirection: "row", gap: space.x2, alignItems: "center" },
    row: { paddingVertical: space.x2, paddingHorizontal: space.x2 },
    quiet: { color: colors.muted },
    gap: { marginTop: space.x6 },
  });
