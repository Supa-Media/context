/** What the side panel's pages are built from: a heading over a group, a row that opens or changes something, and how a metric stands, in words. */
import { useRef, type ReactNode } from "react";
import { StyleSheet, View, type GestureResponderEvent } from "react-native";
import { Icon } from "../../../../design/components/Icon";
import { PressRow } from "../../../../design/components/PressRow";
import { Text } from "../../../../design/components/Text";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import { fonts, layout, leading, pointerType, space, touchType, tracking } from "../../../../design/tokens";
import { useHoverTitle } from "../../../../design/useHoverTitle";
import type { OrgArea, OrgMetric } from "../model";
import { useOrg, type OrgOpen, type OrgUi } from "../orgUi";
import { hasNumber, STANDING_WORDS, standingOf, targetSaid, type Reading } from "../readingWords";
import { nowSaid } from "./panelWords";

/** An area's main number is read on the area's own page; the ones that support it have one each. */
export const metricOpens = (area: OrgArea, metric: OrgMetric): OrgOpen => (area.metrics[0]?.id === metric.id ? { kind: "area", id: area.id } : { kind: "metric", id: metric.id });
/** Whether the panel is open on this, for the row that opened it. */
export const isOpen = (ui: Pick<OrgUi, "open">, what: OrgOpen): boolean => ui.open?.kind === what.kind && ui.open.id === what.id;

/** The panel's title: whatever is open, by name. */
export function PanelTitle({ children }: { children: string }) {
  const { compact } = useOrg();
  const styles = useThemedStyles(makeStyles);
  return (
    <Text role="heading" aria-level={2} style={[styles.title, compact && styles.titleTouch]} testID="org-panel-title">
      {children}
    </Text>
  );
}

export function Group({ title, children, testID }: { title: string; children: ReactNode; testID?: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.group} testID={testID}>
      <Text variant="sectionHead" role="heading" aria-level={3} style={styles.heading}>{title}</Text>
      {children}
    </View>
  );
}

export function PanelRow({ label, name, sub, lead, right, onPress, picks = false, says, testID }: {
  /** The field a row changes: "Held by". */
  label?: string;
  name: string;
  sub?: string;
  lead?: ReactNode;
  /** In place of the arrow. */
  right?: ReactNode;
  /** Absent for a row that only says something. */
  onPress?: (event: GestureResponderEvent) => void;
  /** It opens a menu to choose from, rather than another page. */
  picks?: boolean;
  /** What is on the right, for a screen reader. */
  says?: string;
  testID: string;
}) {
  const { compact } = useOrg();
  const styles = useThemedStyles(makeStyles);
  const size = compact ? styles.wordsTouch : null;
  const words = useRef<View | null>(null);
  useHoverTitle(words, sub === undefined || sub === "" ? name : `${name}, ${sub}`);
  const inside = (
    <>
      {label === undefined ? null : <Text variant="rowTitle" style={[styles.label, size]}>{label}</Text>}
      {lead}
      <View ref={words} style={styles.grow}>
        <Text variant="rowTitle" numberOfLines={1} style={size}>{name}</Text>
        {sub === undefined || sub === "" ? null : <Text variant="rowSub" numberOfLines={1}>{sub}</Text>}
      </View>
      {right ?? (onPress === undefined ? null : <Icon name={picks ? "chevronDown" : "chevronRight"} size={picks ? 16 : 12} />)}
    </>
  );
  if (onPress === undefined) return <View style={[styles.row, compact && styles.rowTouch]} testID={testID}>{inside}</View>;
  return (
    <PressRow
      onPress={onPress}
      accessibilityLabel={[label, name, sub, says].filter(Boolean).join(", ")}
      {...(picks ? { ariaHasPopup: "menu" as const } : {})}
      style={[styles.row, compact && styles.rowTouch]}
      hoverStyle={styles.hover}
      testID={testID}
    >
      {inside}
    </PressRow>
  );
}

/** How a metric stands: a drawn mark and the words, never the mark alone. Nothing where there is nothing to say. */
export function StandingWords({ metric, reading, small = false }: { metric: OrgMetric; reading: Reading; small?: boolean }) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const standing = standingOf(reading);
  if (standing === "none") return null;
  if (standing === "free") return small ? null : <Text variant="rowSub" style={styles.toneWords}>{metric.target === null ? STANDING_WORDS.free : metric.proposed ? "Its target is only proposed" : ""}</Text>;
  const good = standing === "good";
  return (
    <View style={styles.tone}>
      <Icon name={good ? "checkCircle" : "info"} size={small ? 12 : 16} color={good ? colors.ok : colors.statusWarn} />
      <Text variant="rowSub" style={styles.toneWords}>{STANDING_WORDS[standing]}</Text>
    </View>
  );
}

/** A metric as a row: its name and target, its number and how that stands. */
export function MetricRow({ area, metric, name, sub, opens }: { area: OrgArea; metric: OrgMetric; name?: string; sub?: string; opens?: OrgOpen }) {
  const ui = useOrg();
  const styles = useThemedStyles(makeStyles);
  const reading = ui.reading(metric);
  const read = hasNumber(reading);
  return (
    <PanelRow
      name={name ?? metric.name}
      sub={sub ?? targetSaid(metric)}
      says={`${nowSaid(reading)}${read && standingOf(reading) !== "free" ? `, ${STANDING_WORDS[standingOf(reading)].toLowerCase()}` : ""}`}
      onPress={() => ui.openPanel(opens ?? metricOpens(area, metric), true)}
      right={
        <View style={styles.stood}>
          <Text variant="rowTitle" style={read ? styles.number : styles.quiet}>{nowSaid(reading)}</Text>
          <StandingWords metric={metric} reading={reading} small />
        </View>
      }
      testID={`org-panel-row-${opens?.id ?? metric.id}`}
    />
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    title: { fontFamily: fonts.reading, fontSize: pointerType.h2, lineHeight: leading(pointerType.h2, 1.2), fontWeight: "600", letterSpacing: tracking(pointerType.h2, -0.01), color: colors.text },
    titleTouch: { fontSize: touchType.title, lineHeight: leading(touchType.title, 1.2) },
    group: { marginTop: space.x6 },
    heading: { color: colors.muted, marginBottom: space.x1 },
    row: { flexDirection: "row", alignItems: "center", gap: space.x3, minHeight: layout.minTouchTarget, paddingVertical: space.x1, borderTopWidth: 1, borderTopColor: colors.line },
    rowTouch: { minHeight: 52 },
    hover: { backgroundColor: colors.chipFill },
    label: { width: 82, flexShrink: 0, color: colors.muted },
    wordsTouch: { fontSize: touchType.ui, lineHeight: leading(touchType.ui, 1.4) },
    grow: { flex: 1, minWidth: 0 },
    tone: { flexDirection: "row", alignItems: "center", gap: space.x1 },
    toneWords: { color: colors.text2 },
    stood: { alignItems: "flex-end" },
    number: { fontSize: pointerType.lede, lineHeight: leading(pointerType.lede, 1.3), fontWeight: "600", fontVariant: ["tabular-nums"] },
    quiet: { color: colors.muted },
  });
