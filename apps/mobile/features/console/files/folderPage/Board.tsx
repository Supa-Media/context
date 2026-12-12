/**
 * The Board view of a project: a small **Backlog box** above the columns,
 * then one column per status — To do, In progress, Finished by default —
 * each headed in its group's tint, so the order is the same whatever the
 * folder's words are (`boardLayout.ts`). Every status in the folder's list is
 * a column even while nothing is in it, and a word nobody placed asks for its
 * group in its own column's head. It draws tasks only: a note with no status
 * is not a card.
 *
 * The box says how many are parked (owner's pick, 2026-10-11, replacing a
 * full-height rail with sideways words that was hard to read). Pressed, it
 * opens Backlog as the first column, and pressed again folds it away. It takes
 * a dropped card, which parks it (its status becomes the list's Backlog word,
 * the write any column drop makes), and while a card is in the air a tall drop
 * place opens at the left of the columns, so parking never means aiming at a
 * small button. A list with no Backlog word has no box. Where Backlog is a
 * folder (`backlog/` in the page's folder), the box holds what is in it: a
 * card dropped on it moves there, and a parked card dropped on a column moves
 * back out with that column's status (`parked`, `boardLayout.ts`). A long
 * Done column shows its newest few and "Show N more".
 *
 * Moving a card is its status value (`BoardCard.tsx`): a drag with a
 * pointer, or its status button. Either way the card moves at once and comes
 * back, with the reason, if the write is refused. The columns scroll sideways
 * when they outgrow the page, on a phone as on a desktop.
 */

import { StyleSheet, ScrollView, Pressable, View, type LayoutChangeEvent } from "react-native";
import { useEffect, useState, type ReactNode } from "react";
import { Text } from "../../../design/components/Text";
import { radii, space } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { BoardCard } from "./BoardCard";
import type { CardLifecycle } from "./projects/CardSteps";
import { boardLayout, cutColumnWidth, type BoardParked } from "./boardLayout";
import { useColumnDrop } from "./boardDrag";
import { ChooseGroup } from "./ChooseGroup";
import type { ItemActions } from "./items";
import { dropValue, type FolderGroup, type FolderItem } from "./model";
import type { FolderListSource } from "../listBlock/model";
import type { StatusBand } from "./statuses";
import type { StatusTone } from "./StatusPill";
import { projectsLook } from "./projectsLook";

/**
 * Where a card was let go of on a column, with the Projects redesign on (`FolderBoard`'s `onSpotDrop`):
 * on the column's head or in an empty column it changes the status; among a column's cards it re-ranks.
 * `before` is the card a re-rank lands before (null: the end).
 */
export interface ColumnSpot {
  readonly before: string | null;
  readonly onHeader: boolean;
  readonly groupEmpty: boolean;
}

/** A column's width at rest; columns narrow to `BOARD_COLUMN_MIN` before the board scrolls. */
export const BOARD_COLUMN = 240;
const BOARD_COLUMN_MIN = 200;
/** With the Projects redesign, a lane is as wide as the approved mock draws it (about 250 to 340), so a card's status, tape and priority fit on one line. */
const LANE_MIN = 250;
/** The space between two columns (`styles.columns`). */
const COLUMN_GAP = space.x4;
/** Cards a Done column shows before "Show N more". */
const DONE_SHOWN = 5;

export function FolderBoard({
  bands,
  compact,
  now,
  actions,
  parked = null,
  onSpotDrop,
  laneLead,
  lifecycleSource,
  showFace,
  hideUnless,
}: {
  bands: readonly StatusBand[];
  compact: boolean;
  now: number;
  actions: ItemActions;
  /** Where Backlog is a folder: its cards, and the moves in and out of it. */
  parked?: BoardParked | null;
  /**
   * With the Projects redesign on, a drop on a column's header or cards is said here, with where it was let go
   * (`ColumnSpot`), and the page decides what it writes (`projects/dropPlans.ts`). Absent, a drop is a status change.
   */
  onSpotDrop?: (path: string, column: string, spot: ColumnSpot) => void;
  /** What a column's head draws before its label: Lanes' owner face. */
  laneLead?: (group: FolderGroup) => ReactNode;
  /** The page's file source, for a project card's step track (`BoardCard`, the redesign). */
  lifecycleSource?: FolderListSource;
  /** Whether a card draws its owner's face; off on Lanes, where the lane's head already shows it. */
  showFace?: boolean;
  /** Which cards are drawn, by their own lifecycle ("Waiting on me", `projects/boardHead.ts`); absent, all are. */
  hideUnless?: (lifecycle: CardLifecycle | null) => boolean;
}) {
  const styles = useThemedStyles(makeStyles);
  const [dragging, setDragging] = useState<string | null>(null);
  const [backlogOpen, setBacklogOpen] = useState(false);
  const edit = actions.onChoose;
  const board = boardLayout(bands);
  const { columns } = board;
  const backlog: FolderGroup | null =
    parked === null ? board.backlog : { value: board.backlog?.value ?? "backlog", label: "Backlog", items: [...(board.backlog?.items ?? []), ...parked.items] };
  const all = [...bands.flatMap((band) => band.columns.flatMap((column) => column.items)), ...(parked?.items ?? [])];
  const isParked = (path: string) => parked?.items.some((each) => each.path === path) === true;
  const drop = (path: string, column: string) => {
    setDragging(null);
    const item = all.find((each) => each.path === path);
    if (item === undefined) return;
    // Where Backlog is a folder, the rail moves a card in, and a column moves a parked one out.
    if (parked !== null && backlog !== null && column === backlog.value) {
      if (!isParked(path)) parked.park?.(path);
      return;
    }
    if (parked !== null && isParked(path)) return parked.unpark?.(path, column);
    if (edit === null) return;
    const value = dropValue(item, column);
    if (value !== undefined) edit(item, "status", value);
  };
  const split = onSpotDrop !== undefined && projectsLook.redesign;
  const spotDrop = (path: string, column: string, spot: ColumnSpot) => {
    const parkedMove = (parked !== null && backlog !== null && column === backlog.value) || isParked(path);
    if (!split || parkedMove) return drop(path, column);
    setDragging(null);
    onSpotDrop?.(path, column, spot);
  };
  // The room the columns scroll in; past it the columns take one width so the room ends at a column's edge (`cutColumnWidth`).
  const [room, setRoom] = useState(0);
  const onRoom = (event: LayoutChangeEvent) => setRoom(Math.round(event.nativeEvent.layout.width));
  const cut = compact
    ? null
    : cutColumnWidth(room, columns.length + (backlog !== null && backlogOpen ? 1 : 0), projectsLook.redesign ? LANE_MIN : BOARD_COLUMN_MIN, COLUMN_GAP);
  const shared = { compact, now, actions, dragging, onLift: setDragging, canMove: edit !== null, width: cut, lifecycleSource, showFace, hideUnless };
  const canPark = parked === null ? edit !== null : parked.park !== null;
  // The tall drop place opens a beat after the lift: changing the layout inside `dragstart` can cancel the drag.
  const [dropShown, setDropShown] = useState(false);
  useEffect(() => {
    if (dragging === null || !canPark) {
      setDropShown(false);
      return;
    }
    const timer = setTimeout(() => setDropShown(true), 0);
    return () => clearTimeout(timer);
  }, [dragging, canPark]);
  return (
    <View style={styles.board}>
      {backlog === null ? null : (
        <BacklogBox
          group={backlog}
          open={backlogOpen}
          canMove={canPark}
          dragging={dragging !== null}
          onDrop={(path) => drop(path, backlog.value)}
          onPress={() => setBacklogOpen((open) => !open)}
        />
      )}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={cut !== null}
        onLayout={onRoom}
        contentContainerStyle={styles.columns}
        testID="folder-board"
        {...cutData(cut)}
      >
        {backlog === null ? null : backlogOpen ? (
          <Column {...shared} group={backlog} tone="not-started" onDrop={(path) => drop(path, backlog.value)} testID="folder-board-backlog" end={null} />
        ) : dropShown ? (
          <DropPlace group={backlog} onDrop={(path) => drop(path, backlog.value)} />
        ) : null}
        {columns.map(({ group, tone }) => (
          <Column
            key={group.value.toLowerCase()}
            {...shared}
            group={group}
            tone={tone}
            onDrop={(path) => drop(path, group.value)}
            split={split ? (path, spot) => spotDrop(path, group.value, spot) : undefined}
            lead={laneLead?.(group) ?? null}
            testID="folder-board-column"
            end={
              tone === "unplaced" && actions.onPlaceStatus !== null ? (
                <ChooseGroup word={group.value} onPlace={actions.onPlaceStatus} onEditList={actions.onEditStatuses} />
              ) : null
            }
          />
        ))}
      </ScrollView>
    </View>
  );
}

/** `data-cut="<width>"` while the columns take one width to end at an edge; react-native-web draws it, React Native drops it. */
function cutData(cut: number | null): Record<string, unknown> {
  return cut === null ? {} : { dataSet: { cut: String(cut) } };
}

/** Backlog, folded: a small box with its count that opens the column, and takes a dropped card to park it. */
function BacklogBox({
  group,
  open,
  canMove,
  dragging,
  onDrop,
  onPress,
}: {
  group: FolderGroup;
  open: boolean;
  canMove: boolean;
  dragging: boolean;
  onDrop: (path: string) => void;
  onPress: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const [over, setOver] = useState(false);
  const ref = useColumnDrop({ enabled: canMove, onOver: setOver, onDrop });
  const waiting = canMove && dragging;
  return (
    <View style={styles.boxRow}>
      <Pressable
        ref={ref as never}
        onPress={onPress}
        role="button"
        aria-expanded={open}
        accessibilityLabel={`${group.label}, ${group.items.length}`}
        style={[styles.box, (open || over) && styles.boxOpen, waiting && styles.boxWaiting]}
        testID="folder-board-backlog-box"
      >
        <Text variant="tree" style={{ color: waiting ? colors.accentText : colors.text2 }}>
          {group.label}
        </Text>
        <Text variant="tree" style={styles.count}>
          {String(group.items.length)}
        </Text>
      </Pressable>
    </View>
  );
}

/**
 * A group's head: its label in the group's tint, its count, and what sits at
 * its end. The Board's columns and the List's groups both draw it, so a
 * group reads the same on either page. `lead` goes before the label; `onDrop`,
 * where given, makes the head a drop target for a dragged card.
 */
export function GroupHead({
  label,
  count,
  tint,
  rule,
  lead,
  end,
  onDrop,
  caps = false,
  noRule = false,
  testID,
}: {
  label: string;
  count: number;
  /** The Projects List's quiet label, "RANKED · 11" in small capitals over a hairline (the approved mock). */
  caps?: boolean;
  /** The label's colour; the head's default is the page's secondary text. */
  tint?: string;
  /** The rule under the head; defaults to `tint`. */
  rule?: string;
  /** No rule under the head at all (the redesign's Lanes: the owner's face and name stand alone). */
  noRule?: boolean;
  lead?: ReactNode;
  end?: ReactNode;
  onDrop?: (path: string) => void;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const ref = useColumnDrop({ enabled: onDrop !== undefined, onOver: () => undefined, onDrop: onDrop ?? (() => undefined) });
  return (
    <View
      ref={ref as never}
      style={[
        styles.head,
        caps && styles.headCaps,
        { borderBottomColor: rule ?? tint ?? (caps ? colors.line : colors.lineStrong) },
        noRule && styles.headNoRule,
      ]}
      testID={testID}
    >
      {lead}
      {caps ? (
        <Text variant="eyebrow" numberOfLines={1} style={styles.headLabel}>
          {`${label} · ${count}`}
        </Text>
      ) : (
        <>
          <Text variant="tree" numberOfLines={1} style={[styles.headLabel, { color: tint ?? colors.text2 }]}>
            {label}
          </Text>
          <Text variant="tree" style={styles.count}>
            {String(count)}
          </Text>
        </>
      )}
      {end === null || end === undefined ? null : <View style={styles.headEnd}>{end}</View>}
    </View>
  );
}

/** While a card is in the air: a tall place at the left of the columns to drop it and park it. */
function DropPlace({ group, onDrop }: { group: FolderGroup; onDrop: (path: string) => void }) {
  const styles = useThemedStyles(makeStyles);
  const [over, setOver] = useState(false);
  const ref = useColumnDrop({ enabled: true, onOver: setOver, onDrop });
  return (
    <View
      ref={ref as never}
      style={[styles.dropPlace, over && styles.dropPlaceOver]}
      aria-label={`${group.label}, ${group.items.length}`}
      testID="folder-board-backlog-drop"
    />
  );
}

function Column({
  group,
  tone,
  compact,
  now,
  actions,
  canMove,
  dragging,
  onLift,
  onDrop,
  split,
  lead,
  end,
  testID,
  width = null,
  lifecycleSource,
  showFace,
  hideUnless,
}: {
  group: FolderGroup;
  tone: StatusTone;
  compact: boolean;
  /** One fixed width where the Board has more columns than room (`cutColumnWidth`); null, the columns share it. */
  width?: number | null;
  now: number;
  actions: ItemActions;
  canMove: boolean;
  dragging: string | null;
  onLift: (path: string | null) => void;
  onDrop: (path: string) => void;
  /** With the redesign on: the head and the cards are two drop places (`ColumnSpot`); the column itself takes none. */
  split?: (path: string, spot: ColumnSpot) => void;
  /** Drawn before the head's label. */
  lead?: ReactNode;
  /** Drawn at the end of the head: Choose group for a word nobody placed. */
  end: ReactNode;
  testID: string;
  lifecycleSource?: FolderListSource;
  showFace?: boolean;
  hideUnless?: (lifecycle: CardLifecycle | null) => boolean;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const [over, setOver] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const empty = group.items.length === 0;
  const splitOn = split !== undefined && canMove;
  const ref = useColumnDrop({ enabled: canMove && !splitOn, onOver: setOver, onDrop });
  // Among the cards: a card of this column re-ranks before the column's first; anything else is said by the page.
  const cardsRef = useColumnDrop({
    enabled: splitOn,
    onOver: setOver,
    onDrop: (path) => split?.(path, { before: group.items[0]?.path ?? null, onHeader: false, groupEmpty: empty }),
  });
  const done = tone === "done";
  const shown = done && !showAll ? group.items.slice(0, DONE_SHOWN) : group.items;
  const hidden = group.items.length - shown.length;
  // Heads are plain words in ink (grey when done or not started): blue never marks a status (the approved pages mock).
  const tint = tone === "not-started" || tone === "done" ? colors.muted : colors.text;
  const card = (item: FolderItem) => (
    <BoardCard
      key={item.path}
      item={item}
      now={now}
      actions={actions}
      compact={compact}
      done={done}
      lifted={dragging === item.path}
      onLift={(lifted) => onLift(lifted ? item.path : null)}
      {...(lifecycleSource === undefined ? {} : { lifecycleSource })}
      {...(showFace === undefined ? {} : { showFace })}
      {...(hideUnless === undefined ? {} : { hideUnless })}
    />
  );
  return (
    <View
      ref={ref as never}
      style={[
        styles.column,
        projectsLook.redesign && styles.columnWide,
        compact && styles.columnTouch,
        width !== null && !compact && { flexGrow: 0, flexBasis: "auto", width, minWidth: width, maxWidth: width },
      ]}
      testID={testID}
      aria-label={`${group.label}, ${group.items.length}`}
    >
      <GroupHead
        label={group.label}
        count={group.items.length}
        lead={lead}
        tint={tint}
        rule={colors.lineStrong}
        noRule={showFace === false && projectsLook.redesign}
        end={end}
        {...(splitOn ? { onDrop: (path: string) => split?.(path, { before: null, onHeader: true, groupEmpty: empty }) } : {})}
        testID={`${testID}-head`}
      />
      <View
        ref={(splitOn ? cardsRef : undefined) as never}
        style={[styles.cards, over && styles.cardsOver, dragging !== null && empty && styles.cardsWaiting]}
        testID={`${testID}-cards`}
      >
        {shown.map(card)}
        {hidden > 0 ? (
          <Pressable onPress={() => setShowAll(true)} role="button" style={styles.more} testID="folder-board-more">
            <Text variant="tree" style={styles.count}>
              {`Show ${hidden} more`}
            </Text>
          </Pressable>
        ) : null}
        {empty ? (
          <Text variant="meta" style={styles.empty} testID="folder-board-empty">
            {canMove && dragging !== null ? "Drop here" : "Nothing here"}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    board: { flexGrow: 1, gap: space.x3 },
    boxRow: { flexDirection: "row" },
    columns: { flexGrow: 1, flexDirection: "row", gap: COLUMN_GAP, paddingBottom: space.x2 },
    box: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.x2,
      minHeight: 30,
      paddingHorizontal: space.x3,
      borderRadius: radii.md,
      borderWidth: 1,
      borderColor: colors.lineStrong,
    },
    boxOpen: { backgroundColor: colors.surface3 },
    boxWaiting: { borderStyle: "dashed", borderColor: colors.accent },
    // As wide as a column at its narrowest, and as tall as the tallest one beside it.
    dropPlace: { width: BOARD_COLUMN_MIN, minHeight: 240, borderRadius: radii.card, borderWidth: 1.5, borderStyle: "dashed", borderColor: colors.accent },
    dropPlaceOver: { backgroundColor: colors.surface3 },
    column: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: BOARD_COLUMN_MIN, maxWidth: BOARD_COLUMN + 40 },
    columnWide: { minWidth: LANE_MIN, maxWidth: 340 },
    columnTouch: { flexGrow: 0, flexBasis: "auto", width: 264, minWidth: 264, maxWidth: 264 },
    head: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 32, paddingBottom: space.x2, borderBottomWidth: 2 },
    headLabel: { flexShrink: 1, fontWeight: "600" },
    headCaps: { minHeight: 28, paddingBottom: space.x1, borderBottomWidth: StyleSheet.hairlineWidth },
    headNoRule: { borderBottomWidth: 0 },
    count: { color: colors.chromeMuted },
    headEnd: { marginLeft: "auto" },
    // A column is a drop target down its whole height, not only where its cards end.
    cards: { gap: space.x2, marginTop: space.x2, minHeight: 64, padding: 2, borderRadius: radii.card, borderWidth: 1, borderColor: "transparent" },
    cardsOver: { borderColor: colors.lineStrong, backgroundColor: colors.surface3 },
    cardsWaiting: { borderColor: colors.line, borderStyle: "dashed" },
    empty: { color: colors.chromeMuted, paddingVertical: space.x3, textAlign: "center" },
    more: { paddingVertical: space.x2, paddingHorizontal: space.x1 },
  });
