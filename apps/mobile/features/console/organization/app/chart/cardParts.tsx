/** The lines of a card on the chart: an area on its tape, a supporting metric, what waits. */
import { useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { FocusRing } from "../../../../design/components/FocusRing";
import { Icon } from "../../../../design/components/Icon";
import { PickedName } from "../../../../design/components/PickedName";
import { Text } from "../../../../design/components/Text";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import { pointerType, radii, space } from "../../../../design/tokens";
import { useHoverTitle } from "../../../../design/useHoverTitle";
import { AreaPill } from "../AreaPill";
import { areaName, isBusy, seatsHeldBy, type OrgArea, type OrgHolder, type OrgMetric } from "../model";
import type { OrgUi } from "../orgUi";
import { hasNumber, numberWords, readingLabel, waitedWords } from "../readingWords";
import { StandingMark } from "../StandingMark";
import { INSET, SUB, TAPE_TALL } from "./sizes";
import { useCardOrg } from "./still";

/** Names an element for the pointer (`usePointer.web.ts`); React Native drops it. */
export const mark = (data: Record<string, string>): object => ({ dataSet: data });

/** `FocusRing` draws the focus, so the browser's own outline is not drawn round it as well. */
export const ringed: object = { outlineStyle: "none" };

export function AreaButton({ area, short = true, drop = false, gone = false }: { area: OrgArea; short?: boolean; drop?: boolean; gone?: boolean }) {
  const ui = useCardOrg();
  const styles = useThemedStyles(lineStyles);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const metric = area.metrics[0];
  const reading = metric === undefined ? null : ui.reading(metric);
  const name = areaName(ui.model, area, ui.workspace.name);
  const picked = ui.open?.kind === "area" && ui.open.id === area.id;
  return (
    <Pressable
      role="button"
      aria-label={readingLabel(name, metric, reading)}
      aria-current={picked}
      onPress={() => ui.openPanel({ kind: "area", id: area.id })}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={[ringed, styles.shrinks, gone && styles.gone]}
      testID={`org-area-${area.id}`}
      {...mark({ area: area.id })}
    >
      <AreaPill name={name} metric={metric} reading={reading} numbers={ui.show.numbers} look={ui.pills} short={short} picked={picked} drop={drop} lit={hovered} />
      <FocusRing visible={focused} radius={radii.xs} />
    </Pressable>
  );
}

/** A metric that supports an area's main one: a plain line under its tape. */
export function MetricLine({ metric, gone = false }: { metric: OrgMetric; gone?: boolean }) {
  const ui = useCardOrg();
  const styles = useThemedStyles(lineStyles);
  const [focused, setFocused] = useState(false);
  const reading = ui.reading(metric);
  const [now, goal] = numberWords(reading, metric);
  const picked = (ui.open?.kind === "metric" || ui.open?.kind === "setup") && ui.open.id === metric.id;
  return (
    <Pressable
      role="button"
      aria-label={readingLabel(metric.name, metric, reading)}
      aria-current={picked}
      onPress={() => ui.openPanel({ kind: "metric", id: metric.id })}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={[ringed, styles.sub, gone && styles.gone]}
      testID={`org-metric-${metric.id}`}
      {...mark({ metric: metric.id })}
    >
      <StandingMark reading={reading} metric={metric} size={15} look={ui.pills} />
      <View style={styles.grows}>
        <PickedName on={picked} seed={metric.name}>
          <Text numberOfLines={1} style={[styles.words, styles.metric, picked && styles.picked]}>{metric.name}</Text>
        </PickedName>
      </View>
      {ui.show.numbers && hasNumber(reading) ? (
        <Text numberOfLines={1} style={[styles.words, styles.muted]}>
          <Text style={[styles.words, styles.strong]}>{now}</Text>
          {goal}
        </Text>
      ) : null}
      <FocusRing visible={focused} radius={radii.xs} inside />
    </Pressable>
  );
}

/** What waits on a holder, in two parts. Somebody with several positions has one pile, so it is said once, on the first of them. */
function waitWords(ui: Pick<OrgUi, "model" | "load" | "now">, seat: string, holder: OrgHolder): { count: number; rest: string } {
  const first = seatsHeldBy(ui.model, holder.id)[0];
  if (first !== undefined && first.id !== seat) return { count: 0, rest: `Counted with ${first.title}` };
  if (ui.load.size === 0) return { count: 0, rest: "Not counted yet" };
  const load = ui.load.get(holder.id);
  if (load === undefined || load.open === 0) return { count: 0, rest: "Nothing waiting" };
  return { count: load.open, rest: load.oldestAt === null ? "waiting" : `waiting, oldest ${waitedWords(load.oldestAt, ui.now)}` };
}

/** The same for a screen reader, with what the clock's amber says. */
export function waitSaid(ui: Pick<OrgUi, "model" | "load" | "now" | "usual">, seat: string, holder: OrgHolder): string {
  const { count, rest } = waitWords(ui, seat, holder);
  return `${count === 0 ? rest : `${count} ${rest}`}${isBusy(ui.load.get(holder.id), ui.usual) ? ", more than usual" : ""}`;
}

export function WaitLine({ seat, holder }: { seat: string; holder: OrgHolder }) {
  const ui = useCardOrg();
  const styles = useThemedStyles(lineStyles);
  const colors = useColors();
  const { count, rest } = waitWords(ui, seat, holder);
  const line = useRef<View | null>(null);
  useHoverTitle(line, waitSaid(ui, seat, holder));
  return (
    <View ref={line} style={styles.sub}>
      <Icon name="clock" size={12} color={isBusy(ui.load.get(holder.id), ui.usual) ? colors.statusWarn : colors.muted} />
      <Text numberOfLines={1} style={[styles.words, styles.muted, styles.shrinks]}>
        {count === 0 ? null : <Text style={[styles.words, styles.strong]}>{`${count} `}</Text>}
        {rest}
      </Text>
    </View>
  );
}

/** The lines of a card, for the parts that draw more of them (`projectParts.tsx`). */
export const lineStyles = (colors: Colors) =>
  StyleSheet.create({
    shrinks: { flexShrink: 1, minWidth: 0 },
    grows: { flex: 1, minWidth: 0, flexDirection: "row" },
    gone: { opacity: 0.35 },
    sub: { flexDirection: "row", alignItems: "center", gap: space.x1 + 2, width: "100%", height: SUB, paddingHorizontal: INSET + space.x1 + 2, paddingBottom: space.x1 - 1 },
    words: { fontSize: pointerType.ui, lineHeight: TAPE_TALL - space.x1 },
    metric: { color: colors.text2, flexShrink: 1 },
    picked: { color: colors.pickInk, fontWeight: "600" },
    muted: { color: colors.muted, fontVariant: ["tabular-nums"] },
    strong: { color: colors.text, fontWeight: "600", fontVariant: ["tabular-nums"] },
  });
