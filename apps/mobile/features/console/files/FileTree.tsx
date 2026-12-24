import { useMapFolderCount } from "../map/live/mapCounts";
import { memo, useMemo, useRef } from "react";
import { StyleSheet, View, type ViewStyle } from "react-native";
import { PressRow } from "../../design/components/Button";
import { HereMark } from "../../design/components/HereMark";
import { Reveal, useSharedReducedMotion } from "../../design/components/Reveal";
import { useTurnedOn } from "../../design/useEased";
import { useArrivals } from "../../design/useArrivals";
import { Text } from "../../design/components/Text";
import { radii, space } from "../../design/tokens";
import { motion } from "../../design/tokens/motion";
import { useHoverTitle } from "../../design/useHoverTitle";
import { useThemedStyles, type Colors } from "../../design/theme";
import type { DragModifier } from "./dnd";
import type { SyncMark } from "./pendingMarks";
import type { PickGesture } from "./selection";
import { type DropAt } from "./rowInteractionContract";
import { useRowInteractions } from "./rowInteractions";
import { SyncMarkDot, withSyncMark } from "./SyncMarkDot";
import { TreeFolderGlyph } from "./TreeFolderGlyph";
import { TreeDropLine } from "./TreeDropLine";
import { sameRowProps, useSteadyHandlers } from "./treeRowMemo";
import { AgentMark, withAgentMark } from "../agents/AgentMark";
import type { AgentMarkKind } from "../agents/agentActivity";
import type { TreeRow } from "./tree";
import type { DropZone } from "./treeDrop";
import { roomFor } from "./treeRoom";
import { visibilityLabel } from "./types";
import { isSheetPath } from "../../../../mcp/src/sheets/csv.js";
import { isTextFilePath } from "@context/shared/src/fileKinds.cjs";

/**
 * The folder tree.
 *
 * `.tnode` from `docs/design/console-mockup.html`: a 13px indent per level, a
 * quiet trailing marker, the open note's name on the "where you are" highlighter.
 *
 * ## Why the markers look the way they do
 *
 * `privacy.md` is folder defaults plus exact-note exceptions, and the tree is
 * drawn to be a picture of that: **a row says something only when it differs
 * from the folder it is in**, and then it says it in the quietest register the
 * screen has — muted, right-aligned, at the size of metadata. `tree.ts` owns
 * the rule; this file owns the drawing.
 *
 * Two things this used to draw and no longer does, both deliberately:
 *
 *  - **A pill on an exceptional file.** A bordered, tinted, capsule-shaped
 *    label is the loudest object this app can put on a 36pt row, and it was
 *    landing on the one row somebody had already decided about. Loud is not the
 *    same as important. The word alone, right-aligned in `muted`, is Obsidian's
 *    idiom for exactly this class of trailing metadata, and it is legible
 *    without shouting over the name beside it.
 *  - **A dot on every inheriting file.** It existed as a press target rather
 *    than as a statement, and the cost was a mark on every row in the tree —
 *    which is precisely the noise the marker rule exists to prevent, reproduced
 *    one glyph smaller. The capability it carried is not lost: the row's own
 *    menu (`menu.ts`) offers `private`, `team` and "follow the folder" on every
 *    row whether or not it is marked, and it is reachable by right-click on a
 *    pointer and a long press under a thumb.
 *
 * **A marker is a label, never a button** (Dev2, 2026-10-28). It used to flip
 * the row between `private` and `team` on one press, and that press was the
 * worst kind of control: it changed who could read a note, said nothing, and
 * then the word vanished, because the row now matched its folder and the rule
 * above draws nothing for that. Somebody clicking a word to find out what it
 * meant unshared a note and lost the only sign that it had been shared.
 * Visibility is changed where it is spelled out: the row's menu and the share
 * dialog. Hovering the word says what it means.
 *
 * ## Where the operations live now
 *
 * Every file operation used to be a button — a toolbar above the tree and a row
 * of seven above the note. They are on the row itself now, raised by a
 * right-click on a pointer and a long press under a thumb, reached through
 * `rowInteractions` so the *gesture* forks per platform while the items
 * (`menu.ts`) and the drop rules (`dnd.ts`) do not.
 *
 * A row that cannot be dragged is not merely inert: `privacy.md` is generated,
 * so `canDrag` is false for it and the browser refuses the drag outright rather
 * than starting one that `dnd.ts` would have to refuse after the animation.
 *
 * ## There is one presentation, and it is the pointer's
 *
 * **A `touch` prop used to fork every measurement in this file** — a 36pt row
 * at Obsidian's pitch with `hitSlop` making up the 8pt to the touch floor,
 * indent guides, a 15.5pt name, a grey full-width selection, and the trailing
 * marker as a pip rather than a word. It was passed in rather than read from
 * `useFrame`, on the stated grounds that "the same tree is mounted inside the
 * landing page's fake console window". Neither half survived: the landing page
 * mounts no tree, and `<Explorer>` — the only thing that mounts this — is a
 * region `frame.ts` answers `hidden` for at `compact`, so the prop could only
 * ever be `false`.
 *
 * The measurements were not wasted and are not lost. `FolderView` is the
 * phone's browse surface now and carries them (`layout.explorerRow`,
 * `layout.explorerRowSlop`, the `treeTouch` type variant) for the rows it
 * draws; the reference they came off is in `docs/design/obsidian-parity`; and
 * the removed drawing is in the history. What is gone from here is a fork with
 * one caller that could not choose it.
 */
export function FileTree({
  rows,
  onSelect,
  onToggle,
  onMenu,
  onPick,
  drag,
  dropTarget = null,
  carried = NOTHING,
  gap = null,
  pendingStateFor,
  markedPaths,
  agentMarks,
  workspaceId = null,
  iconOf,
  onIconPress,
  onIconIntent,
  onIntent,
}: {
  rows: readonly TreeRow[];
  /** A note row is about to be opened, so its read can start (`FileBrowser.prefetch`). */
  onIntent?: (path: string) => void;
  /** Whose tree this is, for the counts the live map puts on its top folders (`mapCounts.ts`). */
  workspaceId?: string | null;
  /** A folder's own emoji, from "Set icon…"; absent draws every folder with the plain icon. */
  iconOf?: (path: string) => string | null;
  /**
   * A folder's icon was clicked: open its picker at `anchor`, a window point
   * under the icon. Absent for somebody who cannot change one, whose icon is
   * then part of the row like the name. See `TreeFolderGlyph`.
   */
  onIconPress?: (path: string, anchor: { x: number; y: number }) => void;
  /** The pointer is on a folder's icon: start what its picker will ask for. */
  onIconIntent?: (path: string) => void;
  onSelect: (path: string) => void;
  onToggle: (path: string) => void;
  /** Raise the row's menu. Absent where there is nothing to offer. */
  onMenu?: (row: TreeRow, anchor: { x: number; y: number }) => void;
  /**
   * A ⌘/ctrl-click or shift-click on a row — see `selection.ts`. Absent where
   * there is no multi-selection, and a modified click then opens the row like
   * any other.
   */
  onPick?: (path: string, gesture: PickGesture) => void;
  /** Drag wiring. Absent in the read-only demo, which must not offer one. */
  drag?: TreeDragHandlers;
  /**
   * Where a drag would land: a line above or below a row (a folder put in
   * order, `treeDrop.ts`), or a wash on a folder it would go into.
   */
  dropTarget?: { path: string; zone: DropZone } | null;
  /** The rows being dragged: the others make room for them where they would land (`treeRoom.ts`). */
  carried?: readonly string[];
  /** Where the gap for them is, which stays open while the pointer crosses the rows round it. */
  gap?: { path: string; zone: DropZone } | null;
  /**
   * Whether a note's latest edit has reached the bucket — see `pendingMarks`.
   * Absent on a console with no offline layer, which marks nothing.
   */
  pendingStateFor?: (path: string) => SyncMark | null;
  /**
   * Rows with something new under them, from `activity.markedRows`.
   *
   * Paths rather than a predicate, because the rule that decides them is about
   * the tree as a whole — a note gets the dot when every folder above it is
   * open, and the nearest closed folder gets it otherwise — and a per-row
   * question cannot see that. Absent on a console with no activity yet, which
   * marks nothing.
   */
  markedPaths?: ReadonlySet<string>;
  /**
   * Rows an agent read or wrote in the last few minutes, from
   * `agentMarkRows`. The same nearest-open-row rule as `markedPaths`.
   * Absent on a console with no gateway, which marks nothing.
   */
  agentMarks?: ReadonlyMap<string, AgentMarkKind>;
}) {
  const styles = useThemedStyles(makeStyles);
  /*
    A note somebody else just made, or an agent just wrote, eases into the
    tree instead of shoving every row under it down in one frame. See
    `useArrivals` for why a folder opening or a workspace loading does not.
  */
  const arrived = useArrivals(rows.map((row) => row.key));
  // The same functions every time, so a row nothing happened to is not drawn again: see `treeRowMemo.ts`.
  const steady = useSteadyHandlers({ onSelect, onToggle, onMenu, onPick, onIconPress, onIconIntent, onIntent });
  const dragging = useSteadyHandlers({
    onDragStart: drag?.onDragStart,
    onDragOver: drag?.onDragOver,
    onDragLeave: drag?.onDragLeave,
    onDrop: drag?.onDrop,
    onDragEnd: drag?.onDragEnd,
  });
  const room = useMemo(() => roomFor(rows, carried, gap), [rows, carried, gap]);
  const reduced = useSharedReducedMotion();
  return (
    <>
      {rows.map((row) =>
        row.kind === "loading" || row.kind === "empty" ? (
          <Reveal key={row.key} open appear={arrived.has(row.key)}>
            <View style={[styles.node, { paddingLeft: indentFor(row.depth + 1) }]}>
              <Text variant="treeMeta">{row.label}</Text>
            </View>
          </Reveal>
        ) : (
          treeRow(row)
        ),
      )}
    </>
  );

  function treeRow(row: TreeRow) {
    return (
      <TreeItem
        key={row.key}
        row={row}
        appear={arrived.has(row.key)}
        onSelect={steady.onSelect}
        onToggle={steady.onToggle}
        onMenu={steady.onMenu}
        onPick={steady.onPick}
        dragging={dragging}
        // Asked here rather than in the row: the answers depend on more than the row.
        canDrag={drag !== undefined && drag.canDrag(row)}
        canDrop={drag !== undefined && drag.canDrop(row)}
        drop={dropTarget !== null && dropTarget.path === row.path ? dropTarget.zone : null}
        // `null` with nothing in the air, so a row put down is where it landed at once and does not slide there again.
        room={carried.length === 0 ? null : room.held.has(row.key) ? (room.moved.size > 0 ? "gone" : "held") : (room.moved.get(row.key) ?? 0)}
        still={reduced}
        sync={row.kind === "file" ? (pendingStateFor?.(row.path) ?? null) : null}
        marked={markedPaths?.has(row.path) ?? false}
        agent={agentMarks?.get(row.path) ?? null}
        workspaceId={workspaceId}
        folderIcon={row.kind === "folder" || isNoteRow(row) ? (iconOf?.(row.path) ?? null) : null}
        onIconPress={steady.onIconPress}
        onIconIntent={steady.onIconIntent}
        onIntent={steady.onIntent}
      />
    );
  }
}

/** What the tree needs from whoever owns the drag. */
export interface TreeDragHandlers {
  onDragStart: (path: string) => void;
  /** `at`: how far down the row the pointer is, `0` to `1` (`rowInteractionContract`). */
  onDragOver: (path: string, modifiers: readonly DragModifier[], at?: DropAt) => void;
  onDragLeave: (path: string) => void;
  onDrop: (path: string, modifiers: readonly DragModifier[], at?: DropAt) => void;
  onDragEnd: () => void;
  /** Whether this row may be picked up, and whether a drop may land on it. */
  canDrag: (row: TreeRow) => boolean;
  canDrop: (row: TreeRow) => boolean;
}

/** A row and the box it eases in with, drawn again only when something it shows changes. */
const TreeItem = memo(function TreeItem({ appear, ...row }: Parameters<typeof FileRow>[0] & { appear: boolean }) {
  return (
    <Reveal open appear={appear}>
      <FileRow {...row} />
    </Reveal>
  );
}, sameRowProps);

/**
 * One row.
 *
 * Extracted from the map so it can hold a hook — `useRowInteractions` attaches
 * the platform's gesture, and a hook cannot be called inside a loop body.
 */
function FileRow({
  row,
  onSelect,
  onToggle,
  onMenu,
  onPick,
  dragging,
  canDrag,
  canDrop,
  drop,
  room,
  still,
  sync,
  marked,
  agent,
  workspaceId,
  folderIcon,
  onIconPress,
  onIconIntent,
  onIntent,
}: {
  row: TreeRow;
  onIntent?: (path: string) => void;
  workspaceId: string | null;
  /**
   * The emoji this folder or note was given (or a built-in folder's default),
   * or `null`: the plain folder icon, or nothing beside a note. Other files never have one.
   */
  folderIcon: string | null;
  onIconPress?: (path: string, anchor: { x: number; y: number }) => void;
  onIconIntent?: (path: string) => void;
  onSelect: (path: string) => void;
  onToggle: (path: string) => void;
  onMenu?: (row: TreeRow, anchor: { x: number; y: number }) => void;
  onPick?: (path: string, gesture: PickGesture) => void;
  dragging: Partial<Omit<TreeDragHandlers, "canDrag" | "canDrop">>;
  canDrag: boolean;
  canDrop: boolean;
  /** Where a drop on this row would land, or `null` when none is over it. */
  drop: DropZone | null;
  /** While something is dragged: how many rows this one has made way by, or that it is the one in the air. */
  room: number | "held" | "gone" | null;
  /** The viewer asked for no motion: rows make room at once. */
  still: boolean;
  /** This note's edit is not in the bucket yet. `null` for one that is. */
  sync: SyncMark | null;
  /** Something under this row changed since this person last caught up. */
  marked: boolean;
  /** An agent read or wrote this row (or something under it) just now. */
  agent: AgentMarkKind | null;
}) {
  const justOpened = useTurnedOn(row.selected === true);
  const styles = useThemedStyles(makeStyles);
  const sheetRow = row.kind === "file" && isSheetPath(row.path);
  const name = sheetRow ? row.label.replace(/\.csv$/i, "") : row.label;
  // Only while the live map is open, and only on a top folder: see `mapCounts.ts`.
  const mapCount = useMapFolderCount(workspaceId, row.kind === "folder" && row.depth === 0 ? row.path : null);
  const interactions = useRowInteractions({
    path: row.path,
    // Passed through as absent rather than wrapped in a no-op, because
    // "there is no menu here" is a fact the hook has to be able to see: it is
    // what stops a right-click being swallowed by a row that has nothing to
    // put in the browser menu's place.
    onMenu: onMenu === undefined ? undefined : (anchor) => onMenu(row, anchor),
    onPick: onPick === undefined ? undefined : (gesture) => onPick(row.path, gesture),
    canDrag,
    canDrop,
    onDragStart: dragging.onDragStart ?? noopPath,
    onDragOver: dragging.onDragOver ?? noopDrop,
    onDragLeave: dragging.onDragLeave ?? noopPath,
    onDrop: dragging.onDrop ?? noopDrop,
    onDragEnd: dragging.onDragEnd ?? noopVoid,
  });

  return (
    <View
      style={styles.row}
      ref={interactions.ref as never}
    >
      {/* A folder dropped here goes above or below this row: `TreeDropLine`. */}
      {drop === "above" || drop === "below" ? <TreeDropLine side={drop} left={indentFor(row.depth) + 16} /> : null}
      {/* Only what is in the row moves, and the pointer meets it where it is seen (`IN_ROW`). */}
      <View {...{ dataSet: { inRow: "" } }} style={[styles.inRow, drop === "into" && styles.rowDrop, room === null ? null : [still ? null : ROOM_MADE, roomStyle(room)]]}>
      <PressRow
        accessibilityLabel={withAgentMark(
          marked
            ? `${withSyncMark(describeRow(row), sync)}, new`
            : withSyncMark(describeRow(row), sync),
          agent,
        )}
        selected={row.selected}
        ariaCurrent={row.selected}
        onPress={() => (row.kind === "folder" ? onToggle(row.path) : onSelect(row.path))}
        onIntent={row.kind === "file" && onIntent !== undefined ? () => onIntent(row.path) : undefined}
        radius={radii.sm}
        style={StyleSheet.flatten([
          styles.node,
          styles.nodeGrow,
          { paddingLeft: indentFor(row.depth) },
        ])}
        hoverStyle={styles.nodeHover}
        // Unconditional: `useRowInteractions` already returns nothing to
        // spread when there is no menu, and one copy of that rule is the point
        // — a second one here is the copy that would drift.
        {...interactions.pressableProps}
      >
        {/*
          No chevron (the approved mock, Dec 9): a folder row opens and closes
          on press, and its name says open or closed to a screen reader
          (`describeRow`). Every name starts on one line after the glyph box.
        */}
        {/*
          The folder's own glyph, before its name. A file gets
          the same empty box, so the names still start on one line: the box is
          the reserved space, and a file has nothing to draw in it.
        */}
        <View style={styles.glyph}>
          {row.kind !== "folder" && !isNoteRow(row) ? null : (
            <TreeFolderGlyph
              label={row.label}
              icon={folderIcon}
              note={row.kind !== "folder"}
              sheet={sheetRow}
              onPress={onIconPress === undefined ? undefined : (anchor) => onIconPress(row.path, anchor)}
              onIntent={onIconIntent === undefined ? undefined : () => onIconIntent(row.path)}
            />
          )}
        </View>
        {/*
          The open note's name sits on the "where you are" highlighter
          (`HereMark`), drawn behind the name only. Its own row is not washed:
          the UI guide keeps the row plain and marks the name. Only a note or
          file is marked, never a folder (Sayo, 2026-12-23: "folders don't need
          highlights, only actual files do").
        */}
        {row.selected && row.kind !== "folder" ? (
          <HereMark seed={row.path} group="tree" picked={justOpened} testID="tree-here">
            <Text variant="tree" numberOfLines={1} style={[styles.label, styles.nodeSelectedLabel]}>
              {name}
            </Text>
          </HereMark>
        ) : (
          <Text variant="tree" numberOfLines={1} style={[styles.label, marked && styles.labelNew]}>
            {name}
          </Text>
        )}
        {/* A sheet's name without its extension, and `.csv` after it in grey, so it reads apart from a note. */}
        {sheetRow ? (
          <Text variant="treeMeta" style={styles.sheetExt} testID="tree-sheet-ext">
            .csv
          </Text>
        ) : null}
        {/*
          After the name and inside the row, so it reads as a fact about this
          note rather than as one more trailing marker. The visibility word is
          outside the pressable because pressing it changes something; this
          changes nothing, and pressing it should open the note like the rest
          of the row. See `SyncMarkDot` for the shape.
        */}
        {sync === null ? null : <SyncMarkDot mark={sync} />}
        {/*
          Something under this row is new to you: its name is drawn bold, not
          with a dot (UI guide: no coloured dots). The accessibility label
          still says ", new". After the sync mark because the order is the
          order of urgency: "your edit has not landed" is about you and now,
          "somebody else changed this" is about them and earlier.
        */}
        {/*
          The agent mark, last: it is about somebody else's tool and the
          last few minutes, the least urgent of the three. Its words are in
          the row's own name above, because a button's name replaces its
          children's. See `AgentMark` for the shape.
        */}
        {agent === null ? null : <AgentMark kind={agent} />}
        {mapCount === null ? null : (
          <Text variant="treeMeta" style={styles.mapCount} testID="tree-map-count">
            {String(mapCount)}
          </Text>
        )}
      </PressRow>

      <VisibilityMarker row={row} />
      </View>
    </View>
  );
}

/**
 * A note's row, which can take an icon (`iconGroup`): a Markdown note, or a
 * sheet (`.csv`), which opens like one and is drawn with the table glyph.
 */
function isNoteRow(row: TreeRow): boolean {
  return row.kind === "file" && isTextFilePath(row.path);
}

/** The mock's indent: 8pt of leading padding, 18pt more per level, so a child's glyph sits under its folder's name. */
function indentFor(depth: number): number {
  return 8 + 18 * depth;
}

const NOTHING: readonly string[] = [];

const ROW_HEIGHT = 28;
const ROW_GAP = 1;
/** The rows make room at the middle speed. The browser's, since only a pointer drags a row. */
const ROOM_MADE = {
  transitionProperty: "transform, opacity",
  transitionDuration: `${motion.layoutMs}ms`,
  transitionTimingFunction: motion.ease,
} as unknown as ViewStyle;
function roomStyle(room: number | "held" | "gone"): ViewStyle {
  if (room === "held") return { opacity: 0.4 };
  if (room === "gone") return { opacity: 0, pointerEvents: "none" };
  // Over the rows whose places it is in.
  return { transform: [{ translateY: room * (ROW_HEIGHT + ROW_GAP) }], zIndex: room === 0 ? 0 : 1 };
}

function noopPath(_path: string): void {}
function noopDrop(_path: string, _modifiers: readonly DragModifier[]): void {}
function noopVoid(): void {}

function VisibilityMarker({ row }: { row: TreeRow }) {
  const styles = useThemedStyles(makeStyles);
  const ref = useRef<View>(null);
  // Hovering the word is how a person asks what it means.
  useHoverTitle(ref, row.marker === undefined || row.readOnly ? null : describeVisibility(row));
  // `privacy.md` has no visibility of its own — it *is* the visibility — so it
  // says what it is rather than offering a control that would have nothing to
  // do.
  if (row.readOnly) {
    return (
      <View style={styles.marker}>
        <Text
          variant="treeMeta"
          style={styles.markerLabel}
          accessibilityLabel="privacy.md is generated and read-only"
        >
          generated
        </Text>
      </View>
    );
  }

  /*
    Nothing at all for a row that is its folder's default, which is nearly
    every row. Not an empty box either: a reserved 22pt gutter down the right
    of the tree is the same visual weight as the dot it replaced, spent on
    saying nothing. `tree.ts` decides what counts as worth saying.
  */
  if (row.marker === undefined) return null;

  /*
    The word itself. The column beside a document has the width for `team`, and
    the mockup asks for it there.

    A 7pt pip was drawn instead under `touch`, because a 372pt panel over a note
    does not have that width — on a bucket whose root is private and whose PARA
    folders are not, *every* top-level row differs from its parent, so the rule
    "mark only what differs" printed the same word down the whole tree. There is
    no such panel any more (see the file header), so there is one presentation.
  */
  const body = (
    /*
      `team` carries its own colour; `private` does not.

      Down a column of grey names, a second grey word is furniture. The canvas
      gives the one marker that widens who can read a note a hue of its own, and
      leaves `private` — which narrows it, and is the safe direction — quiet.
    */
    <Text
      variant="treeMeta"
      style={[styles.markerLabel, row.marker === "team" && styles.markerTeam]}
      numberOfLines={1}
    >
      {row.marker === undefined ? null : visibilityLabel(row.marker)}
    </Text>
  );

  return (
    <View ref={ref} role="img" style={styles.marker} accessibilityLabel={describeVisibility(row)}>
      {body}
    </View>
  );
}

/**
 * What the marker means, for a screen reader and the hover title. It states
 * the fact and where to change it; the marker itself changes nothing.
 */
export function describeVisibility(row: TreeRow): string {
  const word = row.marker === undefined ? undefined : visibilityLabel(row.marker);
  if (row.kind === "folder") {
    return `${row.label} folder default is ${word}. Change it from the folder's menu.`;
  }
  if (row.marker === undefined) return `${row.label} follows its folder.`;
  if (row.marker === "team") {
    return `${row.label} is shared with the team, unlike its folder. Change it from the note's menu.`;
  }
  return `${row.label} is ${word}, unlike its folder. Change it from the note's menu.`;
}

/*
  What a screen reader hears for the row itself.

  `label`, not `name`: it is what is on screen, and announcing "README dot m d"
  for a row that reads "README" describes a screen the listener is not on. The
  extension is never the distinguishing fact here — every note in a context is
  markdown — and where it *is* (an attachment) `displayName` keeps it.
*/
function describeRow(row: TreeRow): string {
  if (row.kind === "folder") return `${row.label}, folder, ${row.expanded ? "open" : "closed"}`;
  return row.label;
}

const makeStyles = (colors: Colors) => StyleSheet.create({
  /*
    `height` rather than the node's vertical padding.

    The row was 13pt of label with 5pt above and below, which lands at 30 and
    drifts the moment the label's leading changes. The canvas draws 28, flat,
    and a tree is the one place in the product where twenty rows of the same
    height is the whole visual argument — so the height is the row's own and
    the padding inside it is horizontal only.
  */
  row: {
    flexDirection: "row",
    alignItems: "center",
    height: ROW_HEIGHT,
    marginBottom: ROW_GAP,
    borderRadius: radii.sm,
    position: "relative",
  },

  inRow: { flex: 1, alignSelf: "stretch", minWidth: 0, flexDirection: "row", alignItems: "center", borderRadius: radii.sm },

  /**
   * The folder a drop would go into: a wash on the whole row.
   *
   * Folders have an order of their own since 2026-10-18 (`nodes.order`), so a
   * drop *between* rows means something too and draws `TreeDropLine` instead.
   * Notes still list by name, so a note only ever drops into a folder.
   */
  rowDrop: { backgroundColor: colors.accentDim },
  /** `.tnode` */
  node: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    alignSelf: "stretch",
    paddingRight: 8,
    borderRadius: radii.sm,
  },
  nodeGrow: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  nodeHover: { backgroundColor: colors.rowSelected },
  /** The open note's name: in `text` and heavier, on the `HereMark` highlighter. */
  nodeSelectedLabel: { color: colors.text, fontWeight: "600" },
  /** Something new under a name: the name is bold, not dotted (UI guide: no dots). */
  labelNew: { color: colors.text, fontWeight: "600" },
  /** The folder's glyph: 16pt of room, with the gap after it the name needs. */
  glyph: { width: 16, marginRight: 4, alignItems: "center", justifyContent: "center" },
  /** Shrinks before the sync mark after it does — a long name ellipsises, the mark stays. */
  label: { flexShrink: 1, minWidth: 0, color: colors.text2 },
  sheetExt: { color: colors.frameMuted, marginLeft: "auto", paddingLeft: 6 },

  /** The live map's count on a top folder, in the tree's quiet meta type, tabular so it does not jitter. */
  mapCount: { marginLeft: space.x2, color: colors.frameMuted, fontVariant: ["tabular-nums"] },

  /**
   * The trailing metadata's box.
   *
   * No fill, no border, no minimum width, no hover: it is a word, not a
   * button. See the file comment for what used to be here.
   */
  marker: {
    flexGrow: 0,
    flexShrink: 0,
    paddingHorizontal: 10,
    paddingVertical: 2,
    borderRadius: radii.sm,
    alignItems: "flex-end",
    justifyContent: "center",
  },
  markerLabel: { color: colors.muted },
  markerTeam: { color: colors.markTeam },
});
