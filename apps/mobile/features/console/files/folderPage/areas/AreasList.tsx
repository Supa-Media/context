/**
 * The List view of an Areas folder (the owner's approved mock, 2026-12-10): one row per area, nested under
 * the open folder's own row, with sub-areas folded until their chevron is pressed. A row is two lines on the
 * left and its status on the right. Line 1 is the area's name (weight 600 for a top-level area, 500 for a
 * sub-area, indented) with ` · Owner` in muted meta words after it; line 2 is the area's one metric in muted
 * meta words, `Weekly deploys · 412, aim 100+`, or `No metric yet`. The status words on the right
 * (`areaStatus.ts`) are the only colour: "On track", "Under target" or "Needs a look", with a pencil mark.
 * Then ⋯ on hover for the seat menu. The verdict's words are on the hover tip of the metric, the trend and
 * the time range in the side panel.
 *
 * On a phone each area is a block: the same two lines, the status under them; the open folder is a small
 * heading over the list.
 *
 * Presentational only: the tree comes from `seat.ts`, the reading from the page, and every press goes out
 * through a prop. The Chart view reads the same tree. `projectsOf` is still accepted from the page but no
 * longer drawn: the Areas List has no projects column (the mock, 2026-12-10).
 */

import { Platform, Pressable, StyleSheet, View, type GestureResponderEvent, type ViewProps } from "react-native";
import { Path, Svg } from "react-native-svg";
import { Icon } from "../../../../design/components/Icon";
import { StatusWords } from "../../../../design/components/StatusWords";
import { Text } from "../../../../design/components/Text";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import { areasType, pointerType } from "../../../../design/tokens";
import { folderLabel } from "../../paths";
import { OwnerFace, type Face } from "../Glyphs";
import { useRightClick } from "../../rightClick";
import { pressPoint } from "./pressPoint";
import type { Reading } from "./readings";
import { headlineOf } from "./headline";
import { MetricWords } from "./AreaMetricCell";
import { areaStatus } from "./areaStatus";
import type { AreaProjects } from "./areaProjects";
import { areaTitle, type AreaNode, type Seat } from "./seat";
import { useFolds, type FoldHome } from "./foldMemory";
import { radii } from "../../../../design/tokens/radii";

export { shortTarget } from "./shortTarget";

/** How far each level sits in from its parent. */
const INDENT = 16;
const INDENT_PHONE = 16;

export interface AreasListProps {
  tree: AreaNode;
  compact: boolean;
  faceOf: (owner: string | null) => Face;
  label: (owner: string) => string;
  /** One line saying how to reach the owner, "" if unknown: web title and accessibilityHint on the owner face. */
  reach: (owner: string) => string;
  /** The name drawn on the top row: the workspace's name when the open folder is the Areas folder, else the area's own title. */
  rootTitle: string;
  /** An area row opens that area's own page (a phone's press). */
  onOpen: (path: string) => void;
  /** An area row pressed: the side panel on a desktop (a second press opens it), else its page. Defaults to `onOpen`. */
  onArea?: (folder: string) => void;
  /** The area shown in the side panel, drawn selected; null when none. */
  selected?: string | null;
  /** A press on the top row shows it in the side panel too, rather than opening its menu (the owner, 2026-11-24). */
  rootPeeks?: boolean;
  /** Right-click on an area row, or its ⋯ button (`at` null). */
  onMenu: (seat: Seat, at: { x: number; y: number } | null) => void;
  /** The latest reading of a seat's headline metric, a workspace metric's or its `metrics.csv`'s; undefined when there is none. */
  readingOf: (seat: Seat) => Reading | undefined;
  /** Accepted from the page and not drawn: the Areas List has no projects column (the mock, 2026-12-10). */
  projectsOf?: (folder: string) => AreaProjects;
  /** Where the folds are kept for this viewer (`foldMemory.ts`); absent, they last while the page is open. */
  remember?: FoldHome;
}

/** The pointer state a web Pressable reports, which react-native-web adds to RN's. */
interface HoverState {
  readonly hovered?: boolean;
  readonly pressed: boolean;
}

/** The row's depth as a data attribute on web (react-native-web's `dataSet`), so a test and a page reader can see the level. */
function depthProps(depth: number): ViewProps {
  return { dataSet: { depth: String(depth) } } as unknown as ViewProps;
}

/** Everything a row needs from the list, passed down once. */
interface Shared extends Omit<AreasListProps, "tree" | "rootTitle" | "onArea" | "selected" | "rootPeeks" | "projectsOf"> {
  readonly rootPeeks: boolean;
  readonly onArea: (folder: string) => void;
  readonly selected: string | null;
  /** Whether an area's sub-areas are showing: the top row's are on open, every other area's are folded until its chevron is pressed. */
  readonly isOpen: (folder: string) => boolean;
  readonly toggle: (folder: string) => void;
}

export function AreasList({
  tree,
  compact,
  faceOf,
  label,
  reach,
  rootTitle,
  onOpen,
  onArea,
  selected = null,
  rootPeeks = false,
  onMenu,
  readingOf,
  remember,
}: AreasListProps) {
  const styles = useThemedStyles(makeStyles);
  // Folders pressed away from their default: the top row starts open, every area under it starts
  // folded (the owner, 2026-11-25: "collapse the items not on the 1st level, by default on page open").
  // What a viewer presses is kept for them (the owner, 2026-11-26).
  const [flipped, flipFolder] = useFolds(remember === undefined ? undefined : { ...remember, view: "list" });
  const shared: Shared = {
    compact,
    faceOf,
    label,
    reach,
    onOpen,
    onArea: onArea ?? onOpen,
    selected,
    rootPeeks,
    onMenu,
    readingOf,
    isOpen: (folder) => (folder === tree.seat.folder) !== flipped.has(folder),
    toggle: flipFolder,
  };
  const empty = tree.areas.length === 0;
  return (
    <View style={compact ? styles.listPhone : styles.list} testID="areas-list">
      {compact ? <PhoneHead seat={tree.seat} title={rootTitle} shared={shared} /> : null}
      {empty ? (
        <Text variant="meta" style={styles.empty}>
          No areas here yet.
        </Text>
      ) : null}
      {compact ? (
        tree.areas.map((sub, at) => <PhoneBranch key={sub.seat.folder} node={sub} depth={1} first={at === 0} shared={shared} />)
      ) : (
        <AreaBranch node={tree} depth={0} rootTitle={rootTitle} firstTop shared={shared} />
      )}
    </View>
  );
}

/* ------------------------------ pointer: rows ------------------------------ */

/** An area row, then its sub-areas unless folded. Depth 0 is the open folder. */
function AreaBranch({ node, depth, rootTitle, firstTop, shared }: { node: AreaNode; depth: number; rootTitle?: string; firstTop: boolean; shared: Shared }) {
  const open = shared.isOpen(node.seat.folder);
  return (
    <>
      <AreaRow node={node} depth={depth} title={rootTitle} open={open} divided={depth === 1 && !firstTop} shared={shared} />
      {open ? node.areas.map((sub, at) => <AreaBranch key={sub.seat.folder} node={sub} depth={depth + 1} firstTop={at === 0} shared={shared} />) : null}
    </>
  );
}

function AreaRow({
  node,
  depth,
  title,
  open,
  divided,
  shared,
}: {
  node: AreaNode;
  depth: number;
  title?: string;
  open: boolean;
  divided: boolean;
  shared: Shared;
}) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const { seat } = node;
  const root = depth === 0;
  const name = root ? (title ?? areaTitle(seat.name)) : areaTitle(seat.name);
  const headline = headlineOf(seat, shared.readingOf(seat));
  const ownerLabel = seat.owner === null ? null : shared.label(seat.owner);
  const status = areaStatus(headline?.verdict ?? null, ownerLabel);
  const openMenu = (at: { x: number; y: number } | null) => shared.onMenu(seat, at);
  const menuClick = useRightClick((at) => {
    openMenu(at);
    return true;
  });
  return (
    <View ref={menuClick.ref as never}>
      <Pressable
        onPress={(event: GestureResponderEvent) => (root && !shared.rootPeeks ? openMenu(pressPoint(event)) : shared.onArea(seat.folder))}
        accessibilityLabel={root ? `${folderLabel(seat.name)}, seat` : `${folderLabel(seat.name)}, area`}
        testID={root ? "area-row-root" : `area-row-${seat.folder}`}
        {...depthProps(depth)}
        aria-selected={shared.selected === seat.folder}
        style={({ hovered }: HoverState) => [
          styles.areaRow,
          { paddingLeft: depth * INDENT + 4 },
          divided && styles.divided,
          hovered && styles.hover,
          shared.selected === seat.folder && styles.selected,
        ]}
      >
        {({ hovered }: HoverState) => (
          <>
            <View style={styles.nameCell}>
              <Chevron node={node} open={open} size={18} shared={shared} />
              <View style={styles.lines}>
                <Text
                  variant="tree"
                  style={[styles.areaName, depth >= 2 && styles.subName, root && styles.rootName, seat.owner === null && styles.unownedName]}
                  numberOfLines={1}
                >
                  {name}
                  {ownerLabel === null ? null : <Text variant="meta" style={styles.ownerWords}>{` · ${ownerLabel}`}</Text>}
                </Text>
                {root && headline === null ? null : <MetricWords headline={headline} />}
              </View>
            </View>
            <View style={styles.statusCell}>{status === null ? null : <StatusWords tone={status.tone}>{status.words}</StatusWords>}</View>
            {/* In the margin past the row's right edge, on hover only, so it takes no room from the
                row (the owner, 2026-11-24: "remove the deadspace"). The top row's own press opens the menu. */}
            {root ? null : (
              <Pressable
                onPress={(event: GestureResponderEvent) => openMenu(pressPoint(event))}
                accessibilityLabel={`Options for ${folderLabel(seat.name)}`}
                hitSlop={6}
                style={[styles.more, { opacity: hovered ? 1 : 0 }]}
                testID={`area-more-${seat.folder}`}
              >
                <Icon name="more" size={14} color={colors.muted} />
              </Pressable>
            )}
          </>
        )}
      </Pressable>
    </View>
  );
}

/* ------------------------------ phone: blocks ------------------------------ */

/** The open folder on a phone: its name, small and spaced, and its owner's face, over a rule. Pressing it opens the seat menu. */
function PhoneHead({ seat, title, shared }: { seat: Seat; title: string; shared: Shared }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Pressable
      onPress={(event: GestureResponderEvent) => shared.onMenu(seat, pressPoint(event))}
      onLongPress={(event: GestureResponderEvent) => shared.onMenu(seat, pressPoint(event))}
      accessibilityLabel={`${folderLabel(seat.name)}, seat`}
      style={styles.phoneHead}
      testID="area-row-root"
      {...depthProps(0)}
    >
      <Text variant="treeMeta" style={styles.phoneHeadName} numberOfLines={1}>
        {title}
      </Text>
      <OwnerMark owner={seat.owner} size={18} shared={shared} />
    </Pressable>
  );
}

function PhoneBranch({ node, depth, first, shared }: { node: AreaNode; depth: number; first: boolean; shared: Shared }) {
  const styles = useThemedStyles(makeStyles);
  const { seat } = node;
  const open = shared.isOpen(seat.folder);
  const headline = headlineOf(seat, shared.readingOf(seat));
  const ownerLabel = seat.owner === null ? null : shared.label(seat.owner);
  const status = areaStatus(headline?.verdict ?? null, ownerLabel);
  const openMenu = (event: GestureResponderEvent) => shared.onMenu(seat, pressPoint(event));
  return (
    <>
      <Pressable
        // The area's panel, full width (`FolderPage.tsx`), where the page draws one; else its page, as before.
        onPress={() => shared.onArea(seat.folder)}
        onLongPress={openMenu}
        accessibilityLabel={`${folderLabel(seat.name)}, area`}
        testID={`area-row-${seat.folder}`}
        {...depthProps(depth)}
        style={[styles.block, { paddingLeft: (depth - 1) * INDENT_PHONE }, depth === 1 && !first && styles.divided]}
      >
        <View style={styles.blockName}>
          <Chevron node={node} open={open} size={28} shared={shared} phone />
          <View style={styles.lines}>
            <Text variant="treeTouch" style={[styles.blockTitle, depth >= 2 && styles.subName, seat.owner === null && styles.unownedName]} numberOfLines={1}>
              {areaTitle(seat.name)}
              {ownerLabel === null ? null : <Text variant="meta" style={styles.ownerWords}>{` · ${ownerLabel}`}</Text>}
            </Text>
            <MetricWords headline={headline} />
          </View>
        </View>
        {status === null ? null : (
          <View style={styles.blockStatus}>
            <StatusWords tone={status.tone}>{status.words}</StatusWords>
          </View>
        )}
      </Pressable>
      {open ? node.areas.map((sub) => <PhoneBranch key={sub.seat.folder} node={sub} depth={depth + 1} first={false} shared={shared} />) : null}
    </>
  );
}

/** The chevron that folds an area's sub-areas, or the same width of nothing when it has none. */
function Chevron({ node, open, size, shared, phone = false }: { node: AreaNode; open: boolean; size: number; shared: Shared; phone?: boolean }) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const { seat } = node;
  if (node.areas.length === 0) return <View style={{ width: phone ? 18 : size, flexShrink: 0 }} />;
  return (
    <Pressable
      onPress={() => shared.toggle(seat.folder)}
      accessibilityLabel={open ? `Hide areas in ${folderLabel(seat.name)}` : `Show areas in ${folderLabel(seat.name)}`}
      aria-expanded={open}
      hitSlop={6}
      style={[styles.chevron, { width: size, height: size }, phone && styles.chevronPhone]}
      testID={`area-toggle-${seat.folder}`}
    >
      <View style={{ transform: [{ rotate: open ? "90deg" : "0deg" }] }}>
        <Svg width={14} height={14} viewBox="0 0 14 14" aria-hidden>
          <Path d="M5 3l4 4-4 4" fill="none" stroke={colors.muted} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      </View>
    </Pressable>
  );
}

/** The owner's face, with the owner's name and how to reach them on hover and to a screen reader. Used by the phone's heading only. */
function OwnerMark({ owner, size, shared }: { owner: string | null; size: number; shared: Shared }) {
  const hint = owner === null ? "" : shared.reach(owner);
  const webTitle =
    Platform.OS === "web"
      ? ({ title: owner === null ? "No owner" : hint === "" ? shared.label(owner) : `${shared.label(owner)} · ${hint}` } as unknown as ViewProps)
      : {};
  return (
    <View
      accessibilityLabel={owner === null ? "No owner" : shared.label(owner)}
      accessibilityHint={hint === "" ? undefined : hint}
      testID="area-owner"
      style={{ flexShrink: 0 }}
      {...webTitle}
    >
      <OwnerFace face={shared.faceOf(owner)} size={size} />
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    list: { paddingVertical: 4 },
    listPhone: { paddingBottom: 8 },
    empty: { color: colors.muted, paddingHorizontal: 16, paddingVertical: 12 },
    hover: { backgroundColor: colors.chipFill },
    // The open area: the quiet grey of an open row, as on the Projects List (blue means "yours", never "open here").
    selected: { backgroundColor: colors.surface3 },

    // A row: the two lines of name and metric on the left, the status words on the right; the ⋯ floats past the right edge.
    areaRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 16,
      minHeight: 44,
      paddingVertical: 6,
      paddingRight: 12,
      borderRadius: radii.sm,
    },
    divided: { borderTopWidth: 1, borderTopColor: colors.line, borderRadius: 0 },
    nameCell: { flexDirection: "row", alignItems: "center", gap: 8, flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 },
    lines: { flexGrow: 1, flexShrink: 1, minWidth: 0, gap: 2 },
    chevron: { alignItems: "center", justifyContent: "center", borderRadius: radii.sm, flexShrink: 0 },
    chevronPhone: { marginTop: -8, marginBottom: -8, marginLeft: -6, marginRight: -4 },
    areaName: { minWidth: 0, fontSize: pointerType.ui, lineHeight: 18, fontWeight: "600", color: colors.text },
    subName: { fontWeight: "500" },
    rootName: { fontSize: areasType.value },
    unownedName: { color: colors.muted },
    ownerWords: { color: colors.muted, fontWeight: "400" },
    statusCell: { flexShrink: 0, alignItems: "flex-start", maxWidth: "45%" },
    more: {
      position: "absolute",
      right: -28,
      top: "50%",
      marginTop: -12,
      width: 24,
      height: 24,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radii.sm,
    },

    phoneHead: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      marginTop: 22,
      marginBottom: 4,
      paddingBottom: 8,
      borderBottomWidth: 1,
      borderBottomColor: colors.line,
    },
    phoneHeadName: { fontSize: pointerType.ui, lineHeight: 18, fontWeight: "600", color: colors.muted },
    block: { paddingVertical: 10, gap: 6 },
    blockName: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 28 },
    blockTitle: { minWidth: 0, fontSize: pointerType.lede, lineHeight: 20, fontWeight: "600", color: colors.text },
    blockStatus: { paddingLeft: 26, alignItems: "flex-start" },
  });
