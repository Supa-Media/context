/** Everything that stands on the chart's paper: a card for each position, the line for those with no area, and the areas nobody runs. */
import { memo, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { FocusRing } from "../../../../design/components/FocusRing";
import { Icon } from "../../../../design/components/Icon";
import { measureAnchor } from "../../../../design/components/menuAnchor";
import { Text } from "../../../../design/components/Text";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { leading, pointerType, radii, space } from "../../../../design/tokens";
import { useHoverTitle } from "../../../../design/useHoverTitle";
import { HolderFace } from "../HolderFace";
import type { OrgHolder } from "../model";
import { holderWords, type OrgUi } from "../orgUi";
import { counted } from "../readingWords";
import type { CardRow } from "./cardRows";
import { AreaButton, mark, MetricLine, ringed, waitSaid, WaitLine } from "./cardParts";
import type { ChartCard } from "./forest";
import type { Placed } from "./plan";
import { MoreLine, ProjectLine, projectsSaid, ProjectsLine } from "./projectParts";
import { SeatNameField } from "./SeatNameField";
import { StillCard, useCardOrg, type StillOrg } from "./still";
import { FACE, FOOT, HEAD, INSET, LINE } from "./sizes";

/** What is held over the chart: which card or pill was picked up, and what it would land on. */
export interface Hauled {
  readonly kind: "seat" | "area" | "metric";
  readonly id: string;
  readonly over: string | null;
}

interface ChartCardProps extends CardProps {
  still: StillOrg;
  open: OrgUi["open"];
  naming: string | null;
}
interface CardProps {
  node: Placed;
  rows: readonly CardRow[];
  hauled: Hauled | null;
  onPressSeat: (id: string) => void;
}

/** Round the small button that folds a team, so a thumb finds it. */
const THUMB = 12;
/** With no pointer to rest on a card, its buttons are always shown. */
const HOVERS = Platform.OS === "web";

export const ChartCardView = memo(function ChartCardView({ still, open, naming, ...props }: ChartCardProps) {
  const { card } = props.node;
  return (
    <StillCard still={still} open={open} naming={naming}>
      {card.kind === "rest" ? <RestLine node={props.node} card={card} /> : card.kind === "loose" ? <LooseCard {...props} /> : <SeatCard {...props} card={card} />}
    </StillCard>
  );
});

function Rows({ rows, seat, hauled, onPress }: { rows: readonly CardRow[]; seat: string | null; hauled: Hauled | null; /** What a press on the card itself does. */ onPress: () => void }) {
  const styles = useThemedStyles(makeStyles);
  return rows.map((row, i) =>
    row.kind === "wait" ? (
      <WaitLine key="wait" seat={seat ?? ""} holder={row.holder} />
    ) : row.kind === "projects" ? (
      <ProjectsLine key="projects" seat={seat ?? ""} holder={row.holder} onPress={onPress} />
    ) : row.kind === "project" ? (
      <ProjectLine key={row.project.path} project={row.project} onPress={onPress} />
    ) : row.kind === "more" ? (
      <MoreLine key="more" count={row.count} onPress={onPress} />
    ) : row.kind === "metric" ? (
      <MetricLine key={row.metric.id} metric={row.metric} gone={hauled?.kind === "metric" && hauled.id === row.metric.id} />
    ) : (
      <View key={`areas-${i}`} style={styles.pills}>
        {row.pills.map(({ area, short }) => (
          <AreaButton key={area.id} area={area} short={short} drop={hauled?.kind === "metric" && hauled.over === area.id} gone={hauled?.kind === "area" && hauled.id === area.id} />
        ))}
      </View>
    ),
  );
}

function SeatCard({ node, rows, card, hauled, onPressSeat }: CardProps & { card: Extract<ChartCard, { kind: "seat" }> }) {
  const ui = useCardOrg();
  const styles = useThemedStyles(makeStyles);
  const [near, setNear] = useState(false);
  const [focused, setFocused] = useState<"card" | "more" | "fold" | null>(null);
  const more = useRef<View | null>(null);
  const whole = useRef<View | null>(null);
  const { seat, team, folded } = card;
  const holder = holderWords(seat.holder);
  const picked = ui.open?.kind === "seat" && ui.open.id === seat.id;
  const drop = hauled !== null && hauled.kind !== "metric" && hauled.over === seat.id;
  const waits = rows.some((row) => row.kind === "wait") ? `, ${waitSaid(ui, seat.id, seat.holder!)}` : "";
  const projects = rows.some((row) => row.kind === "projects") ? `, ${projectsSaid(ui, seat.id, seat.holder!)}` : "";
  // A name cut on the card is whole on hover.
  useHoverTitle(whole, `${seat.title}, ${holder}`);
  const naming = ui.canEdit && ui.naming === seat.id;
  // A phone's card has no button of its own on it, where a thumb would press it unseen: the page it opens has "Change it".
  const shows = !HOVERS || near || focused !== null;
  return (
    <View
      style={[styles.node, styles.card, at(node), seat.holder === null && styles.vacant, near && styles.near, (picked || drop) && styles.on, drop && styles.drop, hauled?.kind === "seat" && hauled.id === seat.id && styles.gone]}
      onPointerEnter={() => setNear(true)}
      onPointerLeave={() => setNear(false)}
      testID={`org-card-${seat.id}`}
      {...mark({ seat: seat.id, node: node.key })}
    >
      <Pressable
        ref={whole}
        role="button"
        aria-label={`${seat.title}, ${holder}${waits}${projects}`}
        aria-current={picked}
        onPress={() => onPressSeat(seat.id)}
        onFocus={() => setFocused("card")}
        onBlur={() => setFocused(null)}
        style={[ringed, StyleSheet.absoluteFill]}
        testID={`org-seat-${seat.id}`}
      >
        <FocusRing visible={focused === "card"} radius={radii.xl} />
      </Pressable>
      <View style={[styles.head, ui.canEdit && shows && !naming && !ui.compact && styles.beside]}>
        <HolderFace holder={seat.holder} size={FACE} />
        {naming ? <SeatNameField seat={seat} /> : <View style={styles.words}>
          <Text numberOfLines={ui.show.holders ? 1 : 2} style={styles.title}>{seat.title}</Text>
          {ui.show.holders ? <Text numberOfLines={1} style={styles.holder}>{holder}</Text> : null}
        </View>}
      </View>
      <Rows rows={rows} seat={seat.id} hauled={hauled} onPress={() => onPressSeat(seat.id)} />
      {ui.canEdit && !naming && !ui.compact ? (
        <Pressable
          ref={more}
          role="button"
          aria-haspopup="menu"
          aria-label={`Change ${seat.title}`}
          onPress={() => measureAnchor(more.current, (anchor) => ui.askMenu({ kind: "seat", id: seat.id }, anchor))}
          onFocus={() => setFocused("more")}
          onBlur={() => setFocused(null)}
          style={[ringed, styles.more, !shows && styles.hidden]}
          testID={`org-more-${seat.id}`}
          {...mark({ still: "" })}
        >
          <Icon name="compose" size={16} />
          <FocusRing visible={focused === "more"} radius={radii.xs} inside />
        </Pressable>
      ) : null}
      {team > 0 && ui.team?.id !== seat.id && !(ui.everyone && seat.parent === null) ? (
        <Pressable
          role="button"
          aria-expanded={!folded}
          aria-label={`${folded ? "Show" : "Hide"} the ${team} under ${seat.title}`}
          onPress={() => ui.toggleFold(seat.id)}
          onFocus={() => setFocused("fold")}
          onBlur={() => setFocused(null)}
          hitSlop={ui.compact ? THUMB : undefined}
          style={[ringed, styles.fold, !folded && !shows && styles.hidden]}
          testID={`org-fold-${seat.id}`}
          {...mark({ still: "" })}
        >
          <Text style={styles.foldWords}>{team}</Text>
          <Icon name={folded ? "chevronDown" : "chevronUp"} size={12} />
          <FocusRing visible={focused === "fold"} radius={radii.xs} />
        </Pressable>
      ) : null}
    </View>
  );
}

/** The positions under one manager with no area of their own share a line until it is pressed. */
function RestLine({ node, card }: { node: Placed; card: Extract<ChartCard, { kind: "rest" }> }) {
  const ui = useCardOrg();
  const styles = useThemedStyles(makeStyles);
  const [focused, setFocused] = useState(false);
  const holders = [...new Map(card.seats.flatMap((seat): [string, OrgHolder][] => (seat.holder === null ? [] : [[seat.holder.id, seat.holder]]))).values()].slice(0, 3);
  const words = card.open ? `Hide the ${card.seats.length} without an area` : counted(card.seats.length, "other");
  return (
    <Pressable
      role="button"
      aria-expanded={card.open}
      aria-label={card.open ? words : `${words} without an area: ${card.seats.map((seat) => seat.title).join(", ")}`}
      onPress={() => ui.toggleRest(card.id)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={[ringed, styles.node, styles.rest, at(node)]}
      testID={`org-rest-${card.id}`}
      {...mark({ rest: card.id, node: node.key, still: "" })}
    >
      {card.open || holders.length === 0 ? null : <View style={styles.faces}>{holders.map((holder) => <HolderFace key={holder.id} holder={holder} size={20} />)}</View>}
      <Text numberOfLines={1} style={styles.restWords}>{words}</Text>
      <FocusRing visible={focused} radius={radii.xl} inside />
    </Pressable>
  );
}

/** The areas nobody runs yet, kept together so they can be given to somebody. */
function LooseCard({ node, rows, hauled }: CardProps) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View role="group" aria-label="Areas nobody runs" style={[styles.node, styles.card, styles.vacant, at(node)]} testID="org-loose" {...mark({ node: node.key })}>
      <View style={styles.head}>
        <Text style={[styles.title, styles.quiet]}>Areas nobody runs</Text>
      </View>
      <Rows rows={rows} seat={null} hauled={hauled} onPress={() => undefined} />
    </View>
  );
}

const at = (node: Placed) => ({ left: node.x, top: node.y, width: node.w, height: node.h });

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    node: { position: "absolute" },
    card: { backgroundColor: colors.cardSurface, borderWidth: 1, borderColor: colors.lineStrong, borderRadius: radii.xl },
    vacant: { borderStyle: "dashed", borderColor: colors.controlLine },
    near: { borderColor: colors.controlLine },
    on: { borderColor: colors.accent },
    drop: { backgroundColor: colors.surface2 },
    gone: { opacity: 0.35 },
    head: { pointerEvents: "none", flexDirection: "row", alignItems: "center", gap: space.x2, height: HEAD - 1, paddingHorizontal: space.x2 },
    // Room for the button that shows on hover, so it never stands on the name.
    beside: { paddingRight: FACE + FOOT },
    words: { flex: 1, minWidth: 0 },
    title: { fontSize: pointerType.ui, lineHeight: leading(pointerType.ui, 1.2), fontWeight: "600", color: colors.text },
    quiet: { color: colors.muted },
    holder: { fontSize: pointerType.meta, lineHeight: leading(pointerType.meta, 1.25), color: colors.muted },
    pills: { flexDirection: "row", gap: INSET, paddingHorizontal: INSET, height: LINE },
    more: { position: "absolute", top: FOOT, right: FOOT - 1, width: FACE, height: FACE, alignItems: "center", justifyContent: "center", borderRadius: radii.xs, backgroundColor: colors.cardSurface },
    hidden: { opacity: 0 },
    fold: { position: "absolute", alignSelf: "center", bottom: -15, height: 19, flexDirection: "row", alignItems: "center", gap: 3, paddingHorizontal: space.x1 + 1, borderRadius: radii.xs, borderWidth: 1, borderColor: colors.lineStrong, backgroundColor: colors.cardSurface, zIndex: 2 },
    foldWords: { fontSize: pointerType.meta, lineHeight: leading(pointerType.meta, 1.4), fontWeight: "600", color: colors.text2 },
    rest: { flexDirection: "row", alignItems: "center", gap: space.x2, paddingHorizontal: space.x2 + 2 },
    restWords: { fontSize: pointerType.meta, lineHeight: leading(pointerType.meta, 1.4), color: colors.muted, flexShrink: 1 },
    faces: { flexDirection: "row", gap: 3 },
  });
