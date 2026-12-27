import { memo, useMemo, useRef } from "react";
import { StyleSheet, View } from "react-native";
import { G, Path, Rect, Svg } from "react-native-svg";
import type { Anchor } from "../../../design/components/popoverPlacement";
import { measureAnchor } from "../../../design/components/menuAnchor";
import { PickedName } from "../../../design/components/PickedName";
import { PressRow } from "../../../design/components/PressRow";
import { StatusWords } from "../../../design/components/StatusWords";
import { Text } from "../../../design/components/Text";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { fonts, pointerType, radii, space } from "../../../design/tokens";
import { useHoverTitle } from "../../../design/useHoverTitle";
import { useRightClick } from "../../files/rightClick";
import { HolderFace } from "../HolderFace";
import { isBusy, type OrgLoad } from "../model";
import { holderWords } from "../orgUi";
import { counted, waitedWords } from "../readingWords";
import { DESK_BOX, deskPaths, pile, tablePaths } from "./floorDrawing";
import type { PlacedDesk } from "./floorPlan";

const FACE = 54;
/** The desk is drawn a little larger than its own box, and covers the foot of the face behind it. */
const DRAWN = { width: 104, height: 45 } as const;
const BEHIND = 44;
/** Where an envelope leaves and lands, from the desk's own corner. */
export const DESK_MIDDLE = space.x1 + BEHIND;

/** Everything a desk shows, in words: "Pipeline, CTO and 2 more positions. 33 waiting, oldest 33 hours, more than usual". */
export function deskWords({ seat, more }: PlacedDesk, load: OrgLoad | undefined, usual: number, now: number): string {
  const who = `${holderWords(seat.holder)}, ${seat.title}${more > 0 ? ` and ${counted(more, "more position")}` : ""}`;
  if (seat.holder === null || load === undefined) return who;
  if (load.open === 0) return `${who}. Nothing waiting`;
  return `${who}. ${load.open} waiting${load.oldestAt === null ? "" : `, oldest ${waitedWords(load.oldestAt, now)}`}${isBusy(load, usual) ? ", more than usual" : ""}`;
}

/** Somebody at their desk with what waits on them in a pile, or the dashed outline of a desk nobody has. */
export const OfficeDesk = memo(function OfficeDesk({ desk, left, top, width, height, load, usual, now, picked, resting, ground, whole = false, onOpen, onMenu }: {
  desk: PlacedDesk;
  left: number;
  top: number;
  width: number;
  height: number;
  load: OrgLoad | undefined;
  usual: number;
  now: number;
  picked: boolean;
  /** In the break room, at a table. */
  resting: boolean;
  /** What it stands on, so an empty desk hides the foot of the ring behind it. */
  ground: string;
  /** A phone has no hover, so a long title takes a second line instead of being cut. */
  whole?: boolean;
  onOpen: (seat: string) => void;
  onMenu: (seat: string, anchor: Anchor) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const box = useRef<View | null>(null);
  const { seat, more } = desk;
  const words = deskWords(desk, load, usual, now);
  const open = load?.open ?? 0;
  const busy = isBusy(load, usual);
  const rightClick = useRightClick((at) => (onMenu(seat.id, at), true));
  useHoverTitle(box, words);
  return (
    <View
      ref={(node) => {
        box.current = node;
        rightClick.ref?.(node);
      }}
      collapsable={false}
      style={[styles.place, { left, top, width, height }]}
    >
      <PressRow
        accessibilityLabel={words}
        onPress={() => onOpen(seat.id)}
        onLongPress={() => measureAnchor(box.current, (anchor) => onMenu(seat.id, anchor))}
        style={styles.desk}
        hoverStyle={styles.hover}
        radius={radii.control}
        ariaCurrent={picked}
        testID={`org-desk-${seat.id}`}
      >
        <View style={styles.at}>
          <View style={styles.face}>
            <HolderFace holder={seat.holder} size={FACE} />
          </View>
          <View style={styles.drawn}>{resting ? <Table id={seat.id} /> : <Desk id={seat.id} ground={ground} free={seat.holder === null} open={open} busy={busy} />}</View>
          {open > 0 ? <Text style={styles.count}>{open}</Text> : null}
        </View>
        <PickedName on={picked} seed={`desk:${seat.id}`} centered>
          <Text style={[styles.name, picked && styles.picked]} numberOfLines={1}>{holderWords(seat.holder)}</Text>
        </PickedName>
        <View style={styles.title}>
          <Text variant="rowSub" style={[styles.cut, whole && styles.wrapped]} numberOfLines={whole ? 2 : 1}>{seat.title}</Text>
          {more > 0 ? <Text variant="rowSub">{`+${more}`}</Text> : null}
        </View>
        {busy ? <StatusWords tone="waiting" style={styles.busy} numberOfLines={1}>{`${open} waiting`}</StatusWords> : null}
      </PressRow>
    </View>
  );
});

/** From above: the desk, a laptop, and the pile. */
function Desk({ id, ground, free, open, busy }: { id: string; ground: string; free: boolean; open: number; busy: boolean }) {
  const colors = useColors();
  const { edge, laptop } = useMemo(() => deskPaths(id), [id]);
  return (
    <Drawing>
      <Rect x={3} y={5} width={86} height={31} rx={4} fill={free ? ground : colors.surface3} />
      <Path d={edge} fill="none" stroke={colors.controlLine} strokeWidth={1.4} strokeLinecap="round" {...(free ? { strokeDasharray: "4 4" } : {})} />
      {free ? null : (
        <G stroke={colors.controlLine} strokeWidth={1.3} strokeLinecap="round" fill={colors.cardSurface}>
          <Path d={laptop} />
          <Path d="M9 30H32" />
        </G>
      )}
      {pile(id, open).map(({ x, y, turn }, i) => (
        <Rect key={i} x={x} y={y} width={17} height={12} rx={1.5} transform={`rotate(${turn} ${x + 9} ${y + 6})`} fill={colors.cardSurface} stroke={busy ? colors.statusWarn : colors.text2} strokeWidth={1.1} />
      ))}
    </Drawing>
  );
}

function Table({ id }: { id: string }) {
  const colors = useColors();
  const { table, cup } = useMemo(() => tablePaths(id), [id]);
  return (
    <Drawing>
      <Path d={table} fill={colors.surface3} stroke={colors.controlLine} strokeWidth={1.4} />
      <Path d={cup} fill={colors.cardSurface} stroke={colors.controlLine} strokeWidth={1.3} strokeLinecap="round" />
    </Drawing>
  );
}

/** A tall pile stands over the desk's edge. */
const OVER = 6;
function Drawing({ children }: { children: React.ReactNode }) {
  const scale = DRAWN.width / DESK_BOX.width;
  return (
    <Svg width={DRAWN.width} height={DRAWN.height + OVER * scale} viewBox={`0 ${-OVER} ${DESK_BOX.width} ${DESK_BOX.height + OVER}`} style={{ marginTop: -OVER * scale }} aria-hidden>
      {children}
    </Svg>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    place: { position: "absolute" },
    desk: { flex: 1, alignItems: "center", paddingHorizontal: space.x1, paddingTop: space.x1, borderRadius: radii.control },
    hover: { backgroundColor: colors.chipFill },
    at: { width: DRAWN.width, height: BEHIND + DRAWN.height },
    face: { position: "absolute", left: (DRAWN.width - FACE) / 2, top: 0 },
    drawn: { position: "absolute", left: 0, top: BEHIND },
    count: { position: "absolute", right: 38, top: BEHIND + 13, fontFamily: fonts.body, fontSize: pointerType.ui, lineHeight: 20, fontWeight: "600", fontVariant: ["tabular-nums"], color: colors.text },
    name: { fontFamily: fonts.body, fontSize: pointerType.ui, lineHeight: 18, fontWeight: "600", color: colors.text, textAlign: "center" },
    picked: { color: colors.pickInk },
    title: { flexDirection: "row", gap: space.x1, maxWidth: "100%" },
    cut: { flexShrink: 1 },
    wrapped: { textAlign: "center" },
    busy: { alignSelf: "center" },
  });
