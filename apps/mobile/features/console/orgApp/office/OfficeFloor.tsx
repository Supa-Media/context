import { useMemo, useRef } from "react";
import { StyleSheet, View } from "react-native";
import { Circle, Path, Svg } from "react-native-svg";
import { PressRow } from "../../../design/components/PressRow";
import { Text } from "../../../design/components/Text";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { fonts, pointerType, radii, space, touchType } from "../../../design/tokens";
import { useHoverTitle } from "../../../design/useHoverTitle";
import { counted } from "../readingWords";
import { wallPaths } from "./floorDrawing";
import { ROOM, type FloorPlan, type PlacedRoom } from "./floorPlan";

/** A room's floor, its name, which picks its team, and what waits in it. The desks are drawn over it by the office. */
export function RoomHead({ room, phone, first, past, onTeam }: { room: PlacedRoom; /** A day is played again. */ past: boolean; phone: boolean; first: boolean; onTeam: (lead: string) => void }) {
  const styles = useThemedStyles(makeStyles);
  const name = <Text role="heading" aria-level={2} numberOfLines={1} style={[styles.name, room.rest && styles.keeps, phone && styles.touchName]}>{room.name}</Text>;
  const people = room.desks.filter(({ seat }) => seat.holder !== null).length;
  return (
    <View
      style={[styles.room, { width: room.width, height: room.height }, phone ? !first && styles.line : [styles.walled, room.rest && styles.rest]]}
      testID={`org-room-${room.key}`}
    >
      <View style={[styles.head, phone && styles.touchHead]}>
        {room.lead === null ? name : (
          <PressRow accessibilityLabel={`${room.name}, only this team, ${counted(people, "person or bot", "people and bots")}`} onPress={() => onTeam(room.lead!)} style={[styles.press, phone && styles.touch]} hoverStyle={styles.hover} testID={`org-room-name-${room.key}`}>
            {name}
          </PressRow>
        )}
        {room.waiting > 0 && !room.rest ? <Text variant="rowSub" style={[styles.waiting, phone && styles.touchWaiting]}>{`${room.waiting} waiting`}</Text> : null}
        {room.rest ? <RestNote words={past ? "On a break now" : "Nothing waiting or under way"} phone={phone} /> : null}
      </View>
    </View>
  );
}

/** The break room's line. A narrow room cuts this, never its name, and hovering says all of it. */
function RestNote({ words, phone }: { words: string; phone: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const box = useRef<View | null>(null);
  useHoverTitle(box, words);
  return (
    <View ref={box} style={styles.note}>
      <Text variant="rowSub" numberOfLines={1} style={[styles.waiting, styles.note, phone && styles.touchWaiting]}>{words}</Text>
    </View>
  );
}

export function Walls({ plan }: { plan: FloorPlan }) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const paths = useMemo(() => wallPaths(plan), [plan]);
  return (
    <Svg width={plan.width + OUT * 2} height={plan.height + OUT * 2} viewBox={`${-OUT} ${-OUT} ${plan.width + OUT * 2} ${plan.height + OUT * 2}`} style={styles.walls} aria-hidden>
      {paths.map((d, i) => <Path key={i} d={d} fill="none" stroke={colors.text2} strokeWidth={2.6} strokeLinecap="round" opacity={0.75} />)}
    </Svg>
  );
}
/** Half a wall's width and its wobble, outside the floor's own edge. */
const OUT = 4;

export function Plant() {
  const colors = useColors();
  return (
    <Svg width={PLANT} height={PLANT} viewBox="0 0 34 34" aria-hidden>
      <Circle cx={17} cy={17} r={6} fill={colors.surface3} stroke={colors.controlLine} strokeWidth={1.2} />
      {[0, 60, 120, 180, 240, 300].map((turn) => (
        <Path key={turn} d="M17 13C12 9 13 3 17 1C21 3 22 9 17 13Z" transform={`rotate(${turn} 17 17)`} fill={colors.okBorder} stroke={colors.ok} strokeWidth={1.2} />
      ))}
    </Svg>
  );
}
const PLANT = 36;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    room: { position: "relative" },
    walled: { backgroundColor: colors.cardSurface, paddingHorizontal: ROOM.pad },
    rest: { backgroundColor: colors.surface2 },
    line: { borderTopWidth: 1, borderTopColor: colors.line },
    head: { height: ROOM.head, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.x3 },
    touchHead: { height: 52 },
    press: { flexShrink: 1, minWidth: 0, minHeight: 28, justifyContent: "center", marginHorizontal: -space.x1, paddingHorizontal: space.x1, borderRadius: radii.xs },
    touch: { minHeight: 44 },
    hover: { backgroundColor: colors.chipFill },
    keeps: { flexShrink: 0 },
    note: { flexShrink: 1, minWidth: 0 },
    name: { flexShrink: 1, fontFamily: fonts.body, fontSize: pointerType.lede, lineHeight: 22, fontWeight: "600", color: colors.text },
    touchName: { fontSize: touchType.ui },
    waiting: { flexShrink: 0, fontVariant: ["tabular-nums"] },
    touchWaiting: { fontSize: pointerType.ui },
    walls: { position: "absolute", pointerEvents: "none", left: -OUT, top: -OUT },
  });
