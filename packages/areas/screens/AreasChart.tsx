/**
 * The Areas folder as a chart: the open area on top, a column for each area under it, and its sub-areas stacked below
 * once unfolded. On a phone the same tree stands up along one line. A box says the area's name, who holds it, its one
 * number, and how that stands.
 */
import { useEffect, useRef, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { ChartColumn, ChartRow, ChartSub, OwnerFace } from "@context/sdk/folder/parts";
import { areasType, Button, Icon, PickedName, pointerType, PressRow, radii, StatusWords, Text, useHoverTitle, useThemedStyles, type Colors } from "@context/sdk/screens";
import type { AreaMetric, AreaNode, AreasPageProps, Seat } from "./contract";
import { addWords, countWords, holders, NoAreas, SeatArea, SeatMore, spokenArea } from "./SeatTools";

/** Where a box's elbow meets it: the middle of its name's line. */
const ELBOW = 24;
const LINE = 1;
/** Long enough for the side panel to have taken its room, in milliseconds. */
const PANEL_OPENS = 100;

export type AreasChartProps = AreasPageProps;

export function AreasChart(page: AreasChartProps) {
  const styles = useThemedStyles(makeStyles);
  const { tree, compact } = page;
  const empty = tree.areas.length === 0;
  return (
    <View style={[styles.chart, !compact && styles.wide]} testID="areas-chart">
      <View style={compact ? null : styles.top}>
        <Box node={tree} title={page.rootTitle} page={page} root />
      </View>
      {empty ? (
        <NoAreas {...page} />
      ) : compact ? (
        <Standing nodes={tree.areas} page={page} first />
      ) : (
        <ChartRow>
          {tree.areas.map((child, at) => (
            <ChartColumn key={child.seat.folder} at={at} of={tree.areas.length}>
              <Box node={child} title={page.nameOf(child.seat)} page={page} />
              <Under node={child} page={page} />
            </ChartColumn>
          ))}
        </ChartRow>
      )}
    </View>
  );
}

/** A box's sub-areas while it is unfolded, and theirs under them. */
function Under({ node, page }: { node: AreaNode; page: AreasPageProps }) {
  if (!page.isOpen(node.seat.folder)) return null;
  return node.areas.map((sub, at) => (
    <ChartSub key={sub.seat.folder} last={at === node.areas.length - 1} elbow={ELBOW}>
      <Box node={sub} title={page.nameOf(sub.seat)} page={page} />
      <Under node={sub} page={page} />
    </ChartSub>
  ));
}

/** The tree standing up on a phone. Each branch draws its own piece of the line, so it stops at the last box however tall that is. */
function Standing({ nodes, page, first = false }: { nodes: readonly AreaNode[]; page: AreasPageProps; first?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const gap = first ? 16 : 8;
  return (
    <View style={[styles.standing, { marginTop: gap }]}>
      {nodes.map((node, at) => {
        const lift = at === 0 ? gap : 8;
        return (
          <View key={node.seat.folder}>
            <View style={[styles.spine, { top: -lift }, at === nodes.length - 1 ? { height: lift + ELBOW + LINE } : styles.spineOn]} testID="area-line" />
            <View style={styles.elbow} />
            <Box node={node} title={page.nameOf(node.seat)} page={page} />
            {page.isOpen(node.seat.folder) && node.areas.length > 0 ? <Standing nodes={node.areas} page={page} /> : null}
          </View>
        );
      })}
    </View>
  );
}

function Box({ node, title, page, root = false }: { node: AreaNode; title: string; page: AreasPageProps; root?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const { seat } = node;
  const { compact, Mail, onAdd, onArea, onAssign, onMenu } = page;
  const metric = page.metricOf(seat);
  const who = holders(seat, page.label);
  const number = metric === null ? (root ? "" : "No metric yet") : metric.spoken;
  return (
    <SeatArea seat={seat} onMenu={onMenu} style={styles.box} testID={`area-box-${seat.folder}`}>
      <PressRow
        role={root ? "button" : "link"}
        onPress={root ? (event) => onMenu(seat, event) : () => onArea(seat.folder)}
        {...(root ? { ariaHasPopup: "menu" as const } : {})}
        accessibilityLabel={spokenArea(page, seat, title, number)}
        ariaCurrent={page.selected === seat.folder}
        radius={radii.card}
        style={[styles.body, compact && styles.bodyPhone]}
      >
        <Holder seat={seat} title={title} who={who} page={page} />
        <Mail seat={seat} />
        {metric !== null ? <Metric metric={metric}>{root ? metric.climbed : null}</Metric> : root ? null : <Text variant="treeMeta" style={styles.quiet}>No metric yet</Text>}
        {root && node.areas.length > 0 ? <Text variant="treeMeta" style={styles.quiet}>{countWords(node.areas.length, "area")}</Text> : null}
      </PressRow>
      {seat.owner !== null || root || onAssign === null ? null : (
        <View style={styles.assign}>
          <Button label="Assign owner" kind="quiet" size={compact ? "md" : "sm"} onPress={() => onAssign(seat)} testID={`area-assign-${seat.folder}`} />
        </View>
      )}
      {/* On the top box, where it is found however many columns there are. */}
      {!root || onAdd === null || node.areas.length === 0 ? null : (
        <View style={styles.assign}>
          <Button label={addWords(page.inside)} kind="quiet" size={compact ? "md" : "sm"} leading={<Icon name="plus" size={16} />} onPress={() => onAdd(seat)} testID="area-add" />
        </View>
      )}
      {root || node.areas.length === 0 ? null : <FoldLine node={node} title={title} page={page} />}
      <View style={[styles.more, compact && styles.morePhone]}>
        <SeatMore seat={seat} title={title} compact={compact} onMenu={onMenu} />
      </View>
    </SeatArea>
  );
}

function Holder({ seat, title, who, page }: { seat: Seat; title: string; who: string; page: AreasPageProps }) {
  const styles = useThemedStyles(makeStyles);
  const ref = useRef<View>(null);
  const reach = seat.owner === null ? "" : page.reach(seat.owner);
  const on = page.selected === seat.folder;
  // The side panel opening narrows the chart, which could push the very box that was pressed past its edge.
  useEffect(() => {
    const box = ref.current as unknown as { scrollIntoView?: (to: object) => void } | null;
    if (!on || typeof box?.scrollIntoView !== "function") return;
    const once = setTimeout(() => box.scrollIntoView!({ block: "nearest", inline: "center", behavior: "smooth" }), PANEL_OPENS);
    return () => clearTimeout(once);
  }, [on]);
  // The whole of what the box may have cut, and how to reach them.
  useHoverTitle(ref, [title, who, reach].filter((each) => each !== "").join(" · "));
  return (
    <View ref={ref} style={styles.holder}>
      <OwnerFace face={page.faceOf(seat.owner)} size={20} />
      <View style={styles.names}>
        <PickedName on={on} seed={`chart:${seat.folder}`}>
          <Text variant="rowTitle" numberOfLines={2} style={[styles.name, on && styles.picked]}>{title}</Text>
        </PickedName>
        <Text variant="treeMeta" numberOfLines={1} style={styles.quiet}>{who}</Text>
      </View>
    </View>
  );
}

function Metric({ metric, children }: { metric: AreaMetric; children: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  const ref = useRef<View>(null);
  useHoverTitle(ref, metric.tip);
  const { status } = metric;
  return (
    <View ref={ref} style={styles.metric} testID="area-metric">
      <Text variant="treeMeta" numberOfLines={1} style={styles.quiet} testID="area-metric-name">
        {metric.period === "" ? metric.label : `${metric.label} · ${metric.period}`}
      </Text>
      <Row>
        <Text variant="tree" numberOfLines={1} style={metric.value === null || metric.quiet ? styles.noValue : styles.value} testID="area-metric-value">
          {metric.value ?? "No readings yet"}
        </Text>
        {metric.goal === "" ? null : <Text variant="treeMeta" numberOfLines={1} style={styles.goal} testID="area-metric-target">{metric.goal}</Text>}
      </Row>
      {children}
      {status === null ? null : <StatusWords tone={status.tone} variant="meta">{status.words}</StatusWords>}
    </View>
  );
}

function Row({ children }: { children: ReactNode }) {
  return <View style={useThemedStyles(makeStyles).valueLine}>{children}</View>;
}

function FoldLine({ node, title, page }: { node: AreaNode; title: string; page: AreasPageProps }) {
  const styles = useThemedStyles(makeStyles);
  const { folder } = node.seat;
  const open = page.isOpen(folder);
  return (
    <PressRow onPress={() => page.toggle(folder)} ariaExpanded={open} accessibilityLabel={`${open ? "Hide" : "Show"} the areas in ${title}`} style={[styles.fold, page.compact && styles.foldPhone]} radius={radii.card} testID={`area-fold-${folder}`}>
      <Text variant="treeMeta" numberOfLines={1} style={[styles.quiet, styles.foldWords]}>{countWords(node.areas.length)}</Text>
      <Icon name={open ? "chevronUp" : "chevronDown"} size={12} />
    </PressRow>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    chart: { width: "100%" },
    wide: { alignItems: "center" },
    top: { width: 240 },
    quiet: { fontSize: pointerType.meta, lineHeight: 17, color: colors.muted },

    box: { position: "relative", minWidth: 0, backgroundColor: colors.surface2, borderWidth: 1, borderColor: colors.line, borderRadius: radii.card },
    body: { paddingVertical: 12, paddingHorizontal: 14, gap: 10, alignItems: "stretch", flexDirection: "column" },
    bodyPhone: { padding: 16 },
    holder: { flexDirection: "row", alignItems: "flex-start", gap: 10, minWidth: 0, paddingRight: 28 },
    names: { flex: 1, minWidth: 0 },
    name: { fontSize: pointerType.ui, lineHeight: 20, color: colors.text },
    picked: { color: colors.pickInk },
    more: { position: "absolute", top: 8, right: 8 },
    morePhone: { top: 4, right: 4 },
    assign: { alignItems: "flex-start", paddingHorizontal: 14, paddingBottom: 12 },

    metric: { gap: 2, minWidth: 0, alignItems: "stretch" },
    valueLine: { flexDirection: "row", alignItems: "baseline", flexWrap: "wrap", columnGap: 6, minWidth: 0 },
    // Plain ink: how it stands is said in words beside a mark, never by the number's colour.
    value: { fontSize: areasType.value + 4, lineHeight: areasType.value + 10, fontWeight: "700", color: colors.text },
    noValue: { fontSize: pointerType.ui, lineHeight: areasType.value + 10, color: colors.muted },
    goal: { fontSize: pointerType.meta, lineHeight: 18, color: colors.muted },

    fold: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, minHeight: 36, paddingHorizontal: 14, borderTopWidth: LINE, borderTopColor: colors.line, borderTopLeftRadius: 0, borderTopRightRadius: 0 },
    foldPhone: { minHeight: 44, paddingHorizontal: 16 },
    foldWords: { flexShrink: 1 },

    standing: { position: "relative", paddingLeft: 20, gap: 8 },
    spine: { position: "absolute", left: -10, width: LINE, backgroundColor: colors.lineStrong },
    spineOn: { bottom: 0 },
    elbow: { position: "absolute", left: -10, top: ELBOW, width: 10, height: LINE, backgroundColor: colors.lineStrong },
  });
