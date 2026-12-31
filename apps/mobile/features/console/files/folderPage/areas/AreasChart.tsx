/**
 * The Chart view of an open area folder: its accountability chart, as the
 * owner approved it on 2026-11-24 (the Areas redesign board, "Chart view, one
 * metric with trend").
 *
 * On a wide screen it is an org chart: the open folder's seat is one box on
 * top (in the Areas folder itself, named for the workspace), a line runs down
 * from it to a bus across one row of columns, one column per area, and each
 * area's own sub-areas stack under its box along a spine, as compact boxes.
 * On a phone it is the same tree standing up: the top box, then each area
 * under it on a spine, with an area's sub-areas folded under a
 * "2 sub-areas · Subscriptions, Payroll" foot.
 *
 * Trimmed for people who do not live in the numbers (the owner, 2026-11-26,
 * the simplified Areas page): an area's box says its owner's face and name,
 * who holds it, and its one metric: its name with the time it covers, and
 * the value with the goal in words, the value coloured by the verdict from
 * `verdict.ts`, whose words are on its hover tip and read to a screen reader
 * (the owner, 2026-11-26: "colors already do that"). Its sub-areas are folded
 * on every screen under a "6 sub-areas" line; open, each is a
 * compact box with its name, its metric's name and its value, and one with
 * sub-areas of its own folds them the same way (the owner, 2026-11-26). The trend, how
 * the area is run, its projects and its notes are in the side panel. An empty seat is a dashed box
 * with Assign owner. A box opens its area; the top box, a ⋯ and a right-click
 * open the seat options. The page keeps the data; this file only draws it,
 * so it takes every lookup and action as a prop.
 */

import { MailCounts, useBotMail } from "../bots/botHealth";
import { useState } from "react";
import { Platform, Pressable, StyleSheet, View, type GestureResponderEvent } from "react-native";
import { Path, Svg } from "react-native-svg";
import { Button } from "../../../../design/components/Button";
import { Icon } from "../../../../design/components/Icon";
import { Text } from "../../../../design/components/Text";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import { areasType, pointerType } from "../../../../design/tokens";
import { OwnerFace, type Face } from "../Glyphs";
import { useRightClick } from "../../rightClick";
import { pressPoint } from "./pressPoint";
import type { Reading } from "./readings";
import { headlineOf } from "./headline";
import { ChartColumn, ChartRow, ChartSub } from "../ChartLines";
import { ChartMetric } from "./ChartMetric";
import { ObjectiveBar } from "./ObjectiveBar";
import { areaTitle } from "../noteLines";
import type { AreaNode, Seat } from "../areaSeat";
import type { AreaProjects } from "./areaProjects";
import { useFolds, type FoldHome } from "../foldMemory";
import { radii } from "../../../../design/tokens/radii";

export interface AreasChartProps {
  /** Rooted at the open folder. */
  tree: AreaNode;
  /** The top box's name: the workspace's in the Areas folder, else the area's. */
  rootTitle: string;
  /** Phone layout: the tree stands up instead of spreading across. */
  compact: boolean;
  faceOf: (owner: string | null) => Face;
  /** Display name for an owner word. */
  label: (owner: string) => string;
  /** One-line how-to-reach text; "" when unknown. Shown as a hover title on the owner. */
  reach: (owner: string) => string;
  /** Opens an area's own page. */
  onOpen: (folder: string) => void;
  /** An area box pressed: the side panel on a desktop (a second press opens it), else its page. Defaults to `onOpen`. */
  onArea?: (folder: string) => void;
  /** The latest reading of a seat's headline metric, from its `metrics.csv`; undefined when there is none. */
  readingOf: (seat: Seat) => Reading | undefined;
  /** Seat options: from a right-click, the top box, or a ⋯ button (its page coordinates). */
  onMenu: (seat: Seat, at: { x: number; y: number } | null) => void;
  /** Adds a sub-area under a seat; every add button is hidden when null. */
  onAdd: ((parent: Seat) => void) | null;
  /** Opens the seat pop-up on an empty seat; Assign owner is hidden when null. */
  onAssign: ((seat: Seat) => void) | null;
  /** The projects that serve an area or its sub-areas; absent where the Projects folder is not read. */
  projectsOf?: (folder: string) => AreasProjectsCount;
  /** Where the folds are kept for this viewer (`foldMemory.ts`); absent, they last while the page is open. */
  remember?: FoldHome;
}

type AreasProjectsCount = Pick<AreaProjects, "inProgress">;

type Point = { readonly x: number; readonly y: number };
type Ctx = Pick<AreasChartProps, "faceOf" | "label" | "reach" | "onOpen" | "onMenu" | "onAdd" | "onAssign" | "compact" | "readingOf" | "projectsOf"> & {
  readonly onArea: (folder: string) => void;
  /** Whether an area's sub-areas are showing under it. */
  readonly isOpen: (folder: string) => boolean;
  readonly toggle: (folder: string) => void;
};

const pointOf = (event: GestureResponderEvent | undefined): Point | null => (event === undefined ? null : pressPoint(event));

/** A web hover title; none on a phone, where accessibilityHint carries the same words. */
function hoverTitle(text: string): { readonly title?: string } {
  return Platform.OS === "web" && text !== "" ? { title: text } : {};
}

const LINE = 1;

export function AreasChart(props: AreasChartProps) {
  const { tree, rootTitle, compact } = props;
  const styles = useThemedStyles(makeStyles);
  // Every area's sub-areas start folded, on a wide screen as on a phone (the owner, 2026-11-26),
  // and what a viewer unfolds is kept for them (the owner, 2026-11-26).
  const [open, toggle] = useFolds(props.remember === undefined ? undefined : { ...props.remember, view: "chart" });
  const ctx: Ctx = { ...props, onArea: props.onArea ?? props.onOpen, isOpen: (folder) => open.has(folder), toggle };
  return (
    <View style={styles.chart} testID="areas-chart">
      {compact ? <PhoneTree tree={tree} rootTitle={rootTitle} ctx={ctx} /> : <OrgChart tree={tree} rootTitle={rootTitle} ctx={ctx} />}
    </View>
  );
}

/* ------------------------------ wide: org chart ------------------------------ */

function OrgChart({ tree, rootTitle, ctx }: { tree: AreaNode; rootTitle: string; ctx: Ctx }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const root = tree.seat;
  const columns = tree.areas.length + (ctx.onAdd === null ? 0 : 1);
  return (
    <View style={styles.org}>
      <View style={styles.orgRoot}>
        <RootBox node={tree} title={rootTitle} ctx={ctx} />
      </View>
      {tree.areas.length === 0 ? (
        <View style={styles.orgEmpty}>
          <Text variant="meta" style={styles.muted}>
            No sub-areas yet.
          </Text>
          {ctx.onAdd === null ? null : <AddLine label="Add a sub-area" onPress={() => ctx.onAdd?.(root)} />}
        </View>
      ) : (
        <ChartRow>
          {tree.areas.map((child, at) => (
            <ChartColumn key={child.seat.folder} at={at} of={columns}>
              <AreaBox node={child} level={1} ctx={ctx} fold={child.areas.length > 0 ? { open: ctx.isOpen(child.seat.folder), toggle: () => ctx.toggle(child.seat.folder) } : undefined} />
              <SubBranches node={child} ctx={ctx} />
            </ChartColumn>
          ))}
          {ctx.onAdd === null ? null : (
            <ChartColumn at={columns - 1} of={columns}>
              <Pressable onPress={() => ctx.onAdd?.(root)} role="button" accessibilityLabel="Add area" style={styles.ghost} testID="area-add">
                <Svg width={12} height={12} viewBox="0 0 12 12" aria-hidden>
                  <Path d="M6 1.5v9M1.5 6h9" stroke={colors.muted} strokeWidth={1.5} strokeLinecap="round" />
                </Svg>
                <Text variant="tree" style={styles.ghostText}>
                  Add area
                </Text>
              </Pressable>
            </ChartColumn>
          )}
        </ChartRow>
      )}
    </View>
  );
}

/** A box's sub-areas while it is unfolded, each on the spine under it, and theirs under them in turn. */
function SubBranches({ node, ctx }: { node: AreaNode; ctx: Ctx }) {
  if (!ctx.isOpen(node.seat.folder)) return null;
  return (
    <>
      {node.areas.map((sub, index) => (
        <ChartSub key={sub.seat.folder} last={index === node.areas.length - 1}>
          <SubBox node={sub} ctx={ctx} fold={sub.areas.length > 0 ? { open: ctx.isOpen(sub.seat.folder), toggle: () => ctx.toggle(sub.seat.folder) } : undefined} />
          <SubBranches node={sub} ctx={ctx} />
        </ChartSub>
      ))}
    </>
  );
}

/* ------------------------------ phone: standing tree ------------------------------ */

function PhoneTree({ tree, rootTitle, ctx }: { tree: AreaNode; rootTitle: string; ctx: Ctx }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  // Each branch draws its own piece of the spine, so the line stops at the last branch's elbow however tall that box is.
  const branch = (node: AreaNode, level: number, at: number, of: number): React.ReactNode => {
    const shown = ctx.isOpen(node.seat.folder);
    const lift = at === 0 ? (level === 1 ? 16 : 8) : 8;
    return (
      <View key={node.seat.folder}>
        <View style={[styles.spine, { top: -lift }, at === of - 1 ? { height: lift + 29 } : styles.spineOn]} testID="area-line" />
        <View style={styles.elbow} />
        <AreaBox
          node={node}
          level={level}
          ctx={ctx}
          fold={node.areas.length > 0 ? { open: shown, toggle: () => ctx.toggle(node.seat.folder) } : undefined}
        />
        {shown && node.areas.length > 0 ? (
          <View style={[styles.kids, styles.kidsDeep]}>
            {node.areas.map((child, at) => branch(child, level + 1, at, node.areas.length))}
          </View>
        ) : null}
      </View>
    );
  };
  return (
    <View>
      <RootBox node={tree} title={rootTitle} ctx={ctx} />
      {tree.areas.length > 0 ? (
        <View style={styles.kids}>
          {tree.areas.map((child, at) => branch(child, 1, at, tree.areas.length))}
        </View>
      ) : null}
      {tree.areas.length === 0 && ctx.onAdd !== null ? <AddLine label="Add a sub-area" onPress={() => ctx.onAdd?.(tree.seat)} /> : null}
      {tree.areas.length > 0 && ctx.onAdd !== null ? (
        <Pressable onPress={() => ctx.onAdd?.(tree.seat)} role="button" accessibilityLabel="Add area" style={[styles.ghost, styles.ghostPhone]} testID="area-add">
          <Svg width={12} height={12} viewBox="0 0 12 12" aria-hidden>
            <Path d="M6 1.5v9M1.5 6h9" stroke={colors.muted} strokeWidth={1.5} strokeLinecap="round" />
          </Svg>
          <Text variant="tree" style={styles.ghostText}>
            Add area
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/* ------------------------------ the boxes ------------------------------ */

/** The ⋯ in a box's corner: faint until the box is hovered, always shown on a phone. */
function More({ seat, ctx, shown, onHover, style }: { seat: Seat; ctx: Ctx; shown: boolean; onHover: () => void; style: object }) {
  return (
    <Pressable
      role="button"
      onPress={(event: GestureResponderEvent) => ctx.onMenu(seat, pointOf(event))}
      onHoverIn={onHover}
      accessibilityLabel={`Options for ${seat.name}`}
      hitSlop={8}
      style={[style, { opacity: shown || ctx.compact ? 1 : 0.45 }]}
    >
      <Icon name="more" size={14} />
    </Pressable>
  );
}

function ownerLine(seat: Seat, ctx: Ctx): string {
  if (seat.owner === null) return "No owner";
  return `${ctx.label(seat.owner)}${seat.delegate === null ? "" : ` + ${seat.delegate}`}`;
}

/** The open folder's box: its name, who holds it, its metric and how many areas it has. Pressing it opens the seat options. */
function RootBox({ node, title, ctx }: { node: AreaNode; title: string; ctx: Ctx }) {
  const styles = useThemedStyles(makeStyles);
  const { seat } = node;
  const headline = headlineOf(seat, ctx.readingOf(seat));
  const reachText = seat.owner === null ? "" : ctx.reach(seat.owner);
  const menuClick = useRightClick((at) => {
    ctx.onMenu(seat, at);
    return true;
  });
  return (
    <View ref={menuClick.ref as never}>
      <Pressable
        onPress={(event: GestureResponderEvent) => ctx.onMenu(seat, pointOf(event))}
        role="button"
        accessibilityLabel={title}
        style={[styles.rootBox, ctx.compact && styles.rootBoxPhone]}
        testID={`area-box-${seat.folder}`}
      >
        <View style={styles.rootTop}>
          <Text variant="rowTitle" numberOfLines={1} style={styles.rootName}>
            {title}
          </Text>
          <Icon name="more" size={14} />
        </View>
        <View style={styles.ownerRow} accessibilityHint={reachText === "" ? undefined : reachText} {...hoverTitle(reachText)}>
          <OwnerFace face={ctx.faceOf(seat.owner)} size={16} />
          <Text variant="tree" numberOfLines={1} style={styles.rootOwner}>
            {ownerLine(seat, ctx)}
          </Text>
        </View>
        {headline === null || headline.value === null ? null : <ChartMetric headline={headline} />}
        {headline === null ? null : <ObjectiveBar headline={headline} target={seat.metrics[0]?.target ?? null} />}
        {node.areas.length === 0 ? null : (
          <Text variant="treeMeta" style={styles.small}>
            {`${node.areas.length} ${node.areas.length === 1 ? "area" : "areas"}`}
          </Text>
        )}
      </Pressable>
    </View>
  );
}

/** "6 sub-areas": how many areas are folded under a box. The count of those that need a look left with the owner's word (2026-11-26). */
export function insideWords(count: number): string {
  return `${count} ${count === 1 ? "sub-area" : "sub-areas"}`;
}

/** The seat's bot's mail waiting, "2 unread · 5 unreplied": its owner when a bot, else its delegate bot; nothing for none. */
function SeatMail({ seat }: { seat: Seat }) {
  const bot = seat.owner !== null && !seat.owner.startsWith("@") ? seat.owner : seat.delegate !== null && !seat.delegate.startsWith("@") ? seat.delegate : null;
  return <MailCounts mail={useBotMail(bot)} testID={`area-box-mail-${seat.folder}`} />;
}

/** An area's box: name and holder, its metric, and a foot. Unowned, a dashed box offering Assign owner. */
function AreaBox({ node, level, ctx, fold }: { node: AreaNode; level: number; ctx: Ctx; fold?: { open: boolean; toggle: () => void } }) {
  const styles = useThemedStyles(makeStyles);
  const [hovered, setHovered] = useState(false);
  const { seat } = node;
  const title = areaTitle(seat.name);
  const headline = headlineOf(seat, ctx.readingOf(seat));
  const reachText = seat.owner === null ? "" : ctx.reach(seat.owner);
  const menuClick = useRightClick((at) => {
    ctx.onMenu(seat, at);
    return true;
  });
  if (seat.owner === null) return <EmptyBox seat={seat} ctx={ctx} big />;
  return (
    <View style={[styles.box, ctx.compact && styles.boxPhone, hovered && styles.boxHover]} testID={`area-box-${seat.folder}`} ref={menuClick.ref as never}>
      <Pressable
        onPress={() => ctx.onArea(seat.folder)}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        role="link"
        accessibilityLabel={title}
        style={[styles.body, ctx.compact && styles.bodyPhone]}
        {...{ dataSet: { level: String(level) } }}
      >
        <View style={styles.nameBlock}>
          <View style={styles.nameRow} accessibilityHint={reachText === "" ? undefined : reachText} {...hoverTitle(reachText)}>
            <OwnerFace face={ctx.faceOf(seat.owner)} size={16} />
            <Text variant="rowTitle" numberOfLines={1} style={styles.name}>
              {title}
            </Text>
          </View>
          <Text variant="treeMeta" numberOfLines={1} style={styles.ownerText}>
            {ownerLine(seat, ctx)}
          </Text>
          <SeatMail seat={seat} />
        </View>
        {headline === null ? (
          <Text variant="treeMeta" style={styles.small}>
            No metric yet
          </Text>
        ) : (
          <ChartMetric headline={headline} />
        )}
      </Pressable>
      {fold === undefined ? null : (
        <Pressable onPress={fold.toggle} role="button" aria-expanded={fold.open} accessibilityLabel={`${fold.open ? "Hide" : "Show"} the areas in ${title}`} style={styles.fold} testID={`area-fold-${seat.folder}`}>
          <Text variant="treeMeta" numberOfLines={1} style={[styles.small, styles.foldText]}>
            {insideWords(node.areas.length)}
          </Text>
          <Icon name={fold.open ? "chevronUp" : "chevronDown"} size={12} />
        </Pressable>
      )}
      <More seat={seat} ctx={ctx} shown={hovered} onHover={() => setHovered(true)} style={styles.more} />
      {ctx.onAdd === null || ctx.compact ? null : (
        <Pressable
          role="button"
          onPress={() => ctx.onAdd?.(seat)}
          onHoverIn={() => setHovered(true)}
          accessibilityLabel={`Add a sub-area under ${title}`}
          hitSlop={4}
          style={[styles.addSub, { opacity: hovered ? 1 : 0 }]}
          testID={`area-add-sub-${seat.folder}`}
        >
          <Icon name="plus" size={12} />
        </Pressable>
      )}
    </View>
  );
}

/** A sub-area's compact box: face and name, its metric's name, then its value; and the fold of its own sub-areas when it has some. */
function SubBox({ node, ctx, fold }: { node: AreaNode; ctx: Ctx; fold?: { open: boolean; toggle: () => void } }) {
  const styles = useThemedStyles(makeStyles);
  const [hovered, setHovered] = useState(false);
  const { seat } = node;
  const title = areaTitle(seat.name);
  const headline = headlineOf(seat, ctx.readingOf(seat));
  const reachText = seat.owner === null ? "" : `${ctx.label(seat.owner)}${ctx.reach(seat.owner) === "" ? "" : ` · ${ctx.reach(seat.owner)}`}`;
  const menuClick = useRightClick((at) => {
    ctx.onMenu(seat, at);
    return true;
  });
  if (seat.owner === null) return <EmptyBox seat={seat} ctx={ctx} />;
  return (
    <View style={[styles.box, hovered && styles.boxHover]} testID={`area-box-${seat.folder}`} ref={menuClick.ref as never}>
      <Pressable
        onPress={() => ctx.onArea(seat.folder)}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        role="link"
        accessibilityLabel={title}
        style={styles.subBody}
        {...{ dataSet: { level: "2" } }}
      >
        <View style={[styles.nameRow, styles.subNameRow]} {...hoverTitle(reachText)}>
          <OwnerFace face={ctx.faceOf(seat.owner)} size={16} />
          <Text variant="rowTitle" numberOfLines={1} style={styles.subName}>
            {title}
          </Text>
        </View>
        {headline === null ? (
          <Text variant="treeMeta" style={[styles.small, styles.subLine]} numberOfLines={1}>
            No metric yet
          </Text>
        ) : (
          <ChartMetric headline={headline} small style={styles.subLine} />
        )}
      </Pressable>
      {fold === undefined ? null : (
        <Pressable onPress={fold.toggle} role="button" aria-expanded={fold.open} accessibilityLabel={`${fold.open ? "Hide" : "Show"} the areas in ${title}`} style={[styles.fold, styles.subFold]} testID={`area-fold-${seat.folder}`}>
          <Text variant="treeMeta" numberOfLines={1} style={[styles.small, styles.foldText]}>
            {insideWords(node.areas.length)}
          </Text>
          <Icon name={fold.open ? "chevronUp" : "chevronDown"} size={12} />
        </Pressable>
      )}
      <More seat={seat} ctx={ctx} shown={hovered} onHover={() => setHovered(true)} style={styles.subMore} />
    </View>
  );
}

/** An empty seat: a dashed ring for a face, the name, and Assign owner. */
function EmptyBox({ seat, ctx, big = false }: { seat: Seat; ctx: Ctx; big?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const menuClick = useRightClick((at) => {
    ctx.onMenu(seat, at);
    return true;
  });
  return (
    <View style={[styles.empty, ctx.compact && styles.boxPhone]} testID={`area-box-${seat.folder}`} ref={menuClick.ref as never}>
      <Pressable onPress={() => ctx.onArea(seat.folder)} role="link" accessibilityLabel={`${areaTitle(seat.name)}, no owner`} style={styles.emptyName}>
        <View style={styles.ring} />
        <Text variant="rowTitle" numberOfLines={1} style={[styles.subName, styles.emptyTitle, big && styles.name]}>
          {areaTitle(seat.name)}
        </Text>
      </Pressable>
      {ctx.onAssign === null ? null : (
        <Button label="Assign owner" kind="quiet" size="sm" onPress={() => ctx.onAssign?.(seat)} style={{ marginLeft: 24 }} testID={`area-assign-${seat.folder}`} />
      )}
    </View>
  );
}

function AddLine({ label, onPress }: { label: string; onPress: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  return (
    <Pressable onPress={onPress} role="button" style={styles.addLine} testID="area-add">
      <Icon name="plus" size={12} />
      <Text variant="tree" style={{ color: colors.noteLink }}>
        {label}
      </Text>
    </Pressable>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    chart: { width: "100%" },
    muted: { color: colors.muted },
    small: { fontSize: pointerType.meta, lineHeight: 16, color: colors.muted },

    org: { alignItems: "center", width: "100%" },
    orgRoot: { width: 240 },
    orgEmpty: { alignItems: "center", gap: 8, paddingTop: 16 },

    kids: { position: "relative", paddingLeft: 20, marginTop: 16, gap: 8 },
    kidsDeep: { marginTop: 8 },
    spine: { position: "absolute", left: -10, width: LINE, backgroundColor: colors.lineStrong },
    spineOn: { bottom: 0 },
    elbow: { position: "absolute", left: -10, top: 25, width: 10, height: LINE, backgroundColor: colors.lineStrong },

    rootBox: { borderRadius: radii.card, backgroundColor: colors.surface2, borderWidth: 1, borderColor: colors.line, paddingVertical: 10, paddingHorizontal: 12, gap: 6, minWidth: 240 },
    rootBoxPhone: { borderRadius: radii.tile, padding: 16 },
    rootTop: { flexDirection: "row", alignItems: "center", gap: 8 },
    rootName: { flexGrow: 1, flexShrink: 1, fontSize: areasType.value, lineHeight: 20, color: colors.text },
    rootOwner: { flexShrink: 1, fontSize: pointerType.meta, lineHeight: 16, color: colors.text2 },
    ownerRow: { flexDirection: "row", alignItems: "center", gap: 8, minWidth: 0 },

    box: { position: "relative", backgroundColor: colors.surface2, borderWidth: 1, borderColor: colors.line, borderRadius: radii.card, minWidth: 0 },
    boxPhone: { borderRadius: radii.tile },
    boxHover: { borderColor: colors.lineStrong },
    body: { paddingVertical: 10, paddingHorizontal: 12, gap: 8 },
    bodyPhone: { padding: 16 },
    nameBlock: { gap: 2, paddingRight: 20 },
    nameRow: { flexDirection: "row", alignItems: "center", gap: 8, minWidth: 0 },
    name: { flexShrink: 1, minWidth: 0, fontSize: pointerType.ui, lineHeight: 18, color: colors.text },
    ownerText: { fontSize: pointerType.meta, lineHeight: 16, color: colors.muted, paddingLeft: 24 },
    fold: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
      borderTopWidth: 1,
      borderTopColor: colors.line,
      paddingVertical: 10,
      paddingHorizontal: 16,
    },
    foldText: { flexShrink: 1 },
    more: { position: "absolute", top: 9, right: 9, padding: 0 },
    addSub: { position: "absolute", bottom: 8, right: 8, padding: 4, borderRadius: radii.sm, backgroundColor: "transparent" },

    subBody: { paddingVertical: 8, paddingHorizontal: 10, gap: 3 },
    subNameRow: { paddingRight: 18 },
    subName: { flexShrink: 1, minWidth: 0, fontSize: pointerType.ui, lineHeight: 18, color: colors.text },
    subLine: { paddingLeft: 24 },
    subFold: { paddingVertical: 7, paddingLeft: 34, paddingRight: 12 },
    subMore: { position: "absolute", top: 7, right: 8 },

    empty: { borderWidth: 1, borderStyle: "dashed", borderColor: colors.lineStrong, borderRadius: radii.card, paddingVertical: 10, paddingHorizontal: 12, gap: 8 },
    emptyName: { flexDirection: "row", alignItems: "center", gap: 8 },
    ring: { width: 16, height: 16, borderRadius: radii.sm, borderWidth: 1, borderStyle: "dashed", borderColor: colors.lineStrong },
    emptyTitle: { color: colors.muted },

    ghost: {
      height: 44,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      borderWidth: 1,
      borderStyle: "dashed",
      borderColor: colors.lineStrong,
      borderRadius: radii.card,
    },
    ghostPhone: { marginTop: 12, borderRadius: radii.tile },
    ghostText: { fontSize: pointerType.ui, lineHeight: 18, color: colors.muted },
    addLine: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 4 },
  });
