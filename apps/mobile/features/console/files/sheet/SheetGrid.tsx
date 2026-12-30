/**
 * The grid itself: a sticky header of typed column names, a row-number gutter,
 * the rows (virtualised, so a 50,000-row sheet is only ever drawn as far as
 * the window), a footer of calculations, and the `+` header that adds a column.
 *
 * A row's number is its handle: under the pointer it turns into ⋯, and a press
 * (a long-press on a phone) opens the row's menu. The footer's gutter cell
 * holds how many rows show, in the accent while a filter narrows them.
 *
 * A column's width comes from its header when someone set one, by dragging
 * its header's edge (double-click fits it) or with the phone's stepper; the
 * rest share the grid's width. A column set to wrap grows its rows to fit, up
 * to six lines, and then the list measures each row instead of assuming one
 * height.
 *
 * It draws and reports. Selection, editing and every change are the parent's,
 * so the keyboard and the pointer both go through the same handlers.
 */

import { Icon } from "../../../design/components/Icon";
import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { CORNER_CLEAR } from "../../../app/cornerControl";
import { FlatList, Platform, Pressable, ScrollView, StyleSheet, View, type ListRenderItemInfo } from "react-native";
import { Text } from "../../../design/components/Text";
import { pointerType, radii, space } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { selectOptions } from "../../../../../mcp/src/sheets/csv.js";
import { CellDisplay } from "./CellDisplay";
import { spokenCell } from "./spokenCell";
import { CellEditor, type EditorKeys } from "./CellEditor";
import {
  columnWidths,
  COLUMN_WIDTH,
  dragWidth,
  estimateRowHeight,
  fitWidth,
  NARROW_COLUMN_WIDTH,
  ROW_HEIGHT,
  WRAP_PAD,
  wraps,
} from "./columnLayout";
import { MultiSelectPanel } from "./MultiSelectPanel";
import { cellKey } from "./cellNotes";
import { MultiSelectSheet } from "./MultiSelectSheet";
import { ResizeEdge } from "./ResizeEdge";
import { measureNode, type Anchor } from "../../../design/components/Popover";
import {
  calcFor,
  calcValue,
  GUTTER_MIN_WIDTH,
  gutterWidth,
  isNumeric,
  type SheetColumn,
  type SheetData,
  type SheetViewState,
} from "./sheetModel";
import { TypeMark } from "./TypeMark";

export { COLUMN_WIDTH, ROW_HEIGHT };
const ADD_WIDTH = 44;
/** The body's height where nothing gives it more room: a phone, whose page scrolls, and a test. */
const MAX_BODY_HEIGHT = 480;
/** What the grid draws around its rows: the header and footer bands (32 each) and the frame's two borders. */
export const GRID_CHROME_HEIGHT = 66;
/** The footer under a finger: a total is a button. */
const FOOT_TOUCH = 44;
/** The same bands on a touch screen. */
export const GRID_CHROME_HEIGHT_TOUCH = GRID_CHROME_HEIGHT - 32 + FOOT_TOUCH;
/** The fewest rows a grid squeezed by a short window still shows. */
const MIN_BODY_ROWS = 3;

/** Said of a button that opens a menu. */
const opensMenu = (open: boolean) => ({ "aria-haspopup": "menu", "aria-expanded": open }) as object;

/** How an editor closed: "enter" saves and moves down, "tab"/"backtab" across, "save" stays, "blur" only saves. */
export type FinishHow = "enter" | "tab" | "backtab" | "save" | "blur";

export interface GridEditing {
  row: number;
  col: string;
  draft: string;
  /** A multi-select opened by a typed character: the field starts with it. */
  typed?: string;
}

/** A row drawn apart: its menu is open, or a delete of it waits for a second press. */
export interface RowMark {
  row: number;
  tone: "menu" | "armed";
}

/** Rows drawn at a time on the way to a far one: each step draws every row on the page again, so few steps are quicker. */
const REACH_BATCH = 100;

export function SheetGrid({
  sheet,
  columns,
  order,
  view,
  people,
  readOnly,
  selection,
  editing,
  onCellPress,
  onOpenColumn,
  onAddColumn,
  onOpenCalc,
  calcOpen = null,
  onDraft,
  onPick,
  onFinishEdit,
  editorKeys,
  rowMark = null,
  onOpenRow,
  touch = false,
  onResize,
  onEdgeHover,
  widthsOut,
  towardOut,
  maxBodyHeight,
  notes,
}: {
  sheet: SheetData;
  /** The columns that show, in order (hidden ones are left out). */
  columns: SheetColumn[];
  /** The rows that show, as indexes into `sheet.rows`. */
  order: number[];
  view: SheetViewState;
  people: readonly string[];
  readOnly: boolean;
  selection: { row: number; col: string } | null;
  editing: GridEditing | null;
  onCellPress: (row: number, col: string) => void;
  onOpenColumn: (name: string, anchor: Anchor | null) => void;
  onAddColumn: () => void;
  onOpenCalc: (name: string, anchor: Anchor | null) => void;
  /** The column whose total has its menu open. */
  calcOpen?: string | null;
  onDraft: (value: string) => void;
  onPick: (value: string) => void;
  /** Commit the editor, and move as `how` says. */
  onFinishEdit: (how: FinishHow) => void;
  /** The open editor's own keys (a suggestion list's arrows), read by the grid's handler first. */
  editorKeys?: MutableRefObject<EditorKeys | null>;
  rowMark?: RowMark | null;
  /** Open a row's menu from its number. Left out on a read-only sheet. */
  onOpenRow?: (row: number, anchor: Anchor | null) => void;
  /** A touch screen: a multi-select edits in a sheet from the bottom, and no edge drags. */
  touch?: boolean;
  /** A column's edge was dragged or double-clicked: its new width. Left out on a read-only sheet. */
  onResize?: (name: string, width: number) => void;
  /** The pointer is over a column's edge, or left it: the hint says what the edge does. */
  onEdgeHover?: (over: boolean) => void;
  /** Filled with each column's drawn width at every draw. */
  widthsOut?: MutableRefObject<Record<string, number>>;
  /** Filled with what moves the list to a row, null once it is there; false while the grid's width, and so its columns', is not known. */
  towardOut?: MutableRefObject<((row: number | null) => boolean) | null>;
  /**
   * The most the rows may take, when the sheet fills the pane: the room the
   * pane has left under the head, less the grid's own bands. Absent, the body
   * stops at MAX_BODY_HEIGHT, which is what a page that scrolls wants.
   */
  maxBodyHeight?: number;
  /**
   * Cell comments (`CellComments`): the cells with an open thread, which get the
   * corner mark (`cellKey`), and the cell whose thread is open, which gets the
   * comments' amber wash as highlighted words do.
   */
  notes?: { marked: ReadonlySet<string>; open: { row: number; column: string } | null };
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const listRef = useRef<FlatList<number> | null>(null);
  const headerRefs = useRef<Record<string, View | null>>({});
  const calcRefs = useRef<Record<string, View | null>>({});
  const gutterRefs = useRef<Record<number, View | null>>({});
  const [hovered, setHovered] = useState<number | null>(null);
  const cellRefs = useRef<Record<string, View | null>>({});
  // The column being dragged and the width it has so far: drawn live, saved on release.
  const [drag, setDragState] = useState<{ name: string; start: number; width: number } | null>(null);
  const dragRef = useRef<{ name: string; start: number; width: number } | null>(null);
  const setDrag = (next: { name: string; start: number; width: number } | null) => {
    dragRef.current = next;
    setDragState(next);
  };

  const options = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const c of columns) if (c.type === "select" || c.type === "multiselect") out[c.name] = selectOptions(sheet, c.name);
    return out;
  }, [sheet, columns]);

  const selectedIndex = selection ? order.indexOf(selection.row) : -1;
  const toIndex = (index: number) => {
    if (index < 0) return;
    try {
      listRef.current?.scrollToIndex({ index, viewPosition: 0.5, animated: false });
    } catch {
      // Not laid out yet (a first render, or a test): nothing to scroll.
    }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new selection moves the list
  useEffect(() => toIndex(selectedIndex), [selectedIndex]);

  // A column with a width keeps it; the rest share the width the grid has, as a table does, and never go narrower
  // than COLUMN_WIDTH: past that the grid scrolls.
  const [frameWidth, setFrameWidth] = useState(0);
  const [reaching, setReaching] = useState(false);
  if (towardOut)
    towardOut.current = (row) => {
      if (frameWidth === 0) return false;
      setReaching(row !== null);
      if (row === null) return true;
      toIndex(order.indexOf(row));
      return true;
    };
  // The gutter widens with the row count so the footer's count is never cut (N-H3).
  const gutterW = gutterWidth(sheet.rows.length, pointerType.ui);
  const gutterSize = { width: gutterW };
  const chrome = gutterW + (readOnly ? 0 : ADD_WIDTH) + 2;
  // A phone's screen takes narrower columns, as the approved phone design draws them.
  const minWidth = frameWidth > 0 && frameWidth < 600 ? NARROW_COLUMN_WIDTH : COLUMN_WIDTH;
  const widths = columnWidths(columns, frameWidth - chrome, minWidth, drag ? { name: drag.name, width: drag.width } : null);
  const widthOf: Record<string, { width: number }> = Object.fromEntries(columns.map((c, i) => [c.name, { width: widths[i] }]));
  if (widthsOut) widthsOut.current = Object.fromEntries(columns.map((c, i) => [c.name, widths[i]]));
  const bodyWidth = gutterW + widths.reduce((sum, w) => sum + w, 0) + (readOnly ? 0 : ADD_WIDTH);
  // Rows grow to their wrapped cells, so the list measures them; without wrapping every row is one height.
  const wrapping = columns.some(wraps);
  const bodyCap = maxBodyHeight === undefined ? MAX_BODY_HEIGHT : Math.max(MIN_BODY_ROWS * ROW_HEIGHT, maxBodyHeight);
  // Wrapped rows are as tall as they draw: the list's own measure once it has one, an estimate until then.
  const [measured, setMeasured] = useState<number | null>(null);
  const bodyHeight = wrapping
    ? Math.min(bodyCap, measured ?? Math.max(ROW_HEIGHT, order.slice(0, 60).reduce((sum, row) => sum + estimateRowHeight(sheet, row, columns, widths), 0)))
    : Math.min(bodyCap, Math.max(1, order.length) * ROW_HEIGHT);
  // The rule the drag draws down the grid, at the dragged column's right edge.
  const dragAt = drag ? gutterW + widths.slice(0, columns.findIndex((c) => c.name === drag.name) + 1).reduce((sum, w) => sum + w, 0) : 0;
  const shownCount = order.length;

  const renderRow = ({ item: row, index }: ListRenderItemInfo<number>) => {
    const selected = selection?.row === row;
    const mark = rowMark?.row === row ? rowMark.tone : null;
    const hover = hovered === row && onOpenRow !== undefined;
    const handle = mark !== null || hover;
    const openRow = () => measureNode(gutterRefs.current[row], (anchor) => onOpenRow?.(row, anchor));
    return (
      <View
        style={[styles.row, wrapping && styles.rowTall, hover && styles.rowHover, mark === "menu" && styles.rowMenu, mark === "armed" && styles.rowArmed]}
        onPointerEnter={() => setHovered(row)}
        onPointerLeave={() => setHovered((h) => (h === row ? null : h))}
        testID="sheet-row"
      >
        <Pressable
          ref={(node) => {
            gutterRefs.current[row] = node;
          }}
          disabled={onOpenRow === undefined}
          accessibilityRole={onOpenRow === undefined ? undefined : "button"}
          accessibilityLabel={onOpenRow === undefined ? undefined : `Row ${index + 1} menu`}
          {...(onOpenRow === undefined ? {} : opensMenu(mark === "menu"))}
          // A pointer presses the ⋯; a phone, where a tap on the number is easy to make by mistake, holds it.
          onPress={Platform.OS === "web" ? openRow : undefined}
          onLongPress={openRow}
          style={[styles.gutter, gutterSize, wrapping && styles.tall, wrapping && styles.tallTop, hover && styles.gutterHover, mark === "armed" && styles.gutterArmed]}
          testID="sheet-row-handle"
        >
          {handle ? (
            <View style={[styles.handle, mark === "menu" && styles.handleMenu, mark === "armed" && styles.handleArmed]}>
              <Text variant="mono" style={[styles.handleText, mark !== null && styles.handleTextOn]}>
                ⋯
              </Text>
            </View>
          ) : (
            <Text variant="mono" style={styles.gutterText}>
              {index + 1}
            </Text>
          )}
        </Pressable>
        {columns.map((c) => {
          const focused = selected && selection?.col === c.name;
          const isEditing = editing !== null && editing.row === row && editing.col === c.name;
          const text = sheet.rows[row]?.[c.name] ?? "";
          const optionIndex = c.type === "select" ? (options[c.name] ?? []).indexOf(text.trim()) : -1;
          const wrapped = wraps(c);
          const cellStyle = [
            styles.cell,
            widthOf[c.name],
            wrapping && styles.tall,
            wrapping && styles.tallTop,
            isNumeric(c.type) && styles.cellNumber,
            focused && { borderColor: colors.accent, borderWidth: 2, zIndex: 1 },
          ];
          if (isEditing && editing && c.type === "multiselect") {
            const finish = (how: FinishHow) => onFinishEdit(how);
            const anchor = { current: cellRefs.current[c.name] ?? null };
            return (
              <View
                key={c.name}
                ref={(node) => {
                  cellRefs.current[c.name] = node;
                }}
                style={cellStyle}
                testID="sheet-cell"
              >
                <CellDisplay type={c.type} text={editing.draft} optionIndex={-1} options={options[c.name] ?? []} wrap={wrapped} room={widths[columns.indexOf(c)] - 16} />
                {touch ? (
                  <MultiSelectSheet
                    label={c.name}
                    rowLabel={columns[0] && columns[0] !== c ? (sheet.rows[row]?.[columns[0].name] ?? "").trim() : ""}
                    draft={editing.draft}
                    options={options[c.name] ?? []}
                    onDraft={onDraft}
                    onFinish={finish}
                  />
                ) : (
                  <MultiSelectPanel label={c.name} draft={editing.draft} initialTyped={editing.typed ?? ""} options={options[c.name] ?? []} anchor={anchor} onDraft={onDraft} onFinish={finish} />
                )}
              </View>
            );
          }
          if (isEditing && editing) {
            return (
              <View key={c.name} style={[...cellStyle, styles.editing]} testID="sheet-cell">
                <CellEditor
                  type={c.type}
                  label={c.name}
                  draft={editing.draft}
                  choices={c.type === "person" ? people : (options[c.name] ?? [])}
                  keys={editorKeys}
                  onDraft={onDraft}
                  onPick={onPick}
                  onBlur={() => onFinishEdit("blur")}
                  onSubmit={() => onFinishEdit("enter")}
                />
              </View>
            );
          }
          const marked = notes?.marked.has(cellKey(row, c.name)) === true;
          const opened = notes?.open?.row === row && notes.open.column === c.name;
          return (
            <Pressable
              key={c.name}
              accessibilityRole="button"
              accessibilityLabel={`${c.name}, row ${index + 1}, ${spokenCell(c.type, text)}${marked ? ", has comments" : ""}`}
              onPress={() => onCellPress(row, c.name)}
              style={[...cellStyle, opened && { backgroundColor: colors.commentWash }]}
              testID="sheet-cell"
              // Where the cell comments' bar, chip and card find the drawn cell (`CellComments`).
              {...({ dataSet: { sheetCell: cellKey(row, c.name) } } as object)}
            >
              {marked ? <View pointerEvents="none" style={styles.noteMark} testID="sheet-cell-comment-mark" /> : null}
              <CellDisplay
                type={c.type}
                text={text}
                optionIndex={optionIndex}
                options={options[c.name] ?? []}
                wrap={wrapped}
                room={widths[columns.indexOf(c)] - 16}
              />
            </Pressable>
          );
        })}
        {readOnly ? null : <View style={[styles.addCell, wrapping && styles.tall]} />}
      </View>
    );
  };

  return (
    <ScrollView horizontal style={styles.scroll} contentContainerStyle={!touch && frameWidth > 0 && bodyWidth > frameWidth ? styles.cornerClear : undefined} onLayout={(event) => setFrameWidth(event.nativeEvent.layout.width)}>
      <View style={[styles.table, { width: bodyWidth }]} testID="sheet-grid">
        <View style={styles.header}>
          <View style={[styles.gutterHead, gutterSize, styles.gutterHeadMark]}>
            <Text variant="mono" style={styles.gutterText}>
              #
            </Text>
          </View>
          {columns.map((c, i) => {
            const sort = view.sort?.column === c.name ? view.sort.direction : null;
            const dragging = drag?.name === c.name;
            return (
              // Each slot sits above the one to its right, so the half of its edge that overhangs the next header still takes the pointer.
              <View key={c.name} style={[styles.headSlot, widthOf[c.name], { zIndex: columns.length - i }]}>
              <Pressable
                ref={(node) => {
                  headerRefs.current[c.name] = node;
                }}
                accessibilityRole="button"
                accessibilityHint="Column menu"
                onPress={() => measureNode(headerRefs.current[c.name], (anchor) => onOpenColumn(c.name, anchor))}
                style={[styles.headCell, widthOf[c.name], dragging && styles.headDragging]}
                testID="sheet-header"
              >
                <TypeMark type={c.type} label={c.type} />
                <Text variant="meta" numberOfLines={1} style={styles.headName}>
                  {c.name}
                </Text>
                {sort === null ? null : (
                  <Icon name={sort === "asc" ? "chevronUp" : "chevronDown"} size={12} />
                )}
              </Pressable>
              {onResize === undefined || touch ? null : (
                <ResizeEdge
                  name={c.name}
                  active={dragging}
                  color={colors.accent}
                  onStart={() => setDrag({ name: c.name, start: widthOf[c.name].width, width: widthOf[c.name].width })}
                  onMove={(moved) => {
                    const d = dragRef.current;
                    if (d && d.name === c.name) setDrag({ ...d, width: dragWidth(d.start, moved) });
                  }}
                  onEnd={() => {
                    const d = dragRef.current;
                    setDrag(null);
                    if (d && d.name === c.name && d.width !== d.start) onResize(c.name, d.width);
                  }}
                  onFit={() => onResize(c.name, fitWidth(sheet, c, order))}
                  onHover={(over) => onEdgeHover?.(over)}
                />
              )}
              </View>
            );
          })}
          {readOnly ? null : (
            <Pressable accessibilityRole="button" accessibilityLabel="Add a column" onPress={onAddColumn} style={styles.addHead} testID="sheet-add-column">
              <Icon name="plus" size={16} />
            </Pressable>
          )}
        </View>
        <FlatList
          ref={listRef}
          data={order}
          keyExtractor={(row) => String(row)}
          renderItem={renderRow}
          // Every row one height until a column wraps; then the list measures, and a scroll to a row not yet drawn waits for it.
          getItemLayout={wrapping ? undefined : (_, index) => ({ length: ROW_HEIGHT, offset: ROW_HEIGHT * index, index })}
          onScrollToIndexFailed={(info) => {
            listRef.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false });
          }}
          onContentSizeChange={(_, height) => setMeasured(order.length === 0 ? null : Math.ceil(height))}
          style={{ height: bodyHeight }}
          initialNumToRender={20}
          maxToRenderPerBatch={reaching ? REACH_BATCH : undefined}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={
            <Text variant="meta" style={styles.empty} testID="sheet-empty">
              {sheet.rows.length === 0 ? "No rows yet." : "No rows match these filters."}
            </Text>
          }
        />
        <View style={[styles.footer, touch && styles.footTouch]}>
          <View style={[styles.gutterHead, gutterSize, styles.gutterHeadMark]}>
            <Text
              variant="mono"
              style={[styles.footCount, shownCount !== sheet.rows.length && styles.countNarrowed]}
              accessibilityLabel={`${shownCount} ${shownCount === 1 ? "row" : "rows"}`}
              testID="sheet-row-count"
            >
              {shownCount}
            </Text>
          </View>
          {columns.map((c) => {
            if (c.type === "checkbox") {
              const checked = order.filter((r) => sheet.rows[r]?.[c.name]?.trim() === "true").length;
              return (
                <View key={c.name} style={[styles.footCell, widthOf[c.name]]}>
                  <Text variant="meta" style={styles.footCount}>
                    {checked} checked
                  </Text>
                </View>
              );
            }
            const kind = calcFor(view, c);
            const figure = calcValue(kind, sheet, c, order);
            return (
              <Pressable
                key={c.name}
                ref={(node) => {
                  calcRefs.current[c.name] = node;
                }}
                accessibilityRole="button"
                accessibilityLabel={`Calculate ${c.name}`}
                {...opensMenu(calcOpen === c.name)}
                onPress={() => measureNode(calcRefs.current[c.name], (anchor) => onOpenCalc(c.name, anchor))}
                style={[styles.footCell, touch && styles.footTouch, widthOf[c.name], isNumeric(c.type) && styles.cellNumber]}
                testID="sheet-calc"
              >
                {(state) =>
                  kind === "None" || figure === "" ? (
                    // As the approved design has it: an empty footer says nothing until a pointer is over it; a phone, with no hover, always says it.
                    <Text variant="meta" style={[styles.calcHint, Platform.OS === "web" && !(state as { hovered?: boolean }).hovered && styles.calcHintIdle]}>
                      Calculate
                    </Text>
                  ) : (
                    <Text variant="meta" style={styles.footFigure}>
                      <Text variant="meta" style={styles.footKind}>
                        {kind}{" "}
                      </Text>
                      {figure}
                    </Text>
                  )
                }
              </Pressable>
            );
          })}
          {readOnly ? null : <View style={styles.addCell} />}
        </View>
        {drag === null ? null : <View pointerEvents="none" style={[styles.dragRule, { left: dragAt - 1 }]} testID="sheet-drag-rule" />}
      </View>
    </ScrollView>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    // `width: 100%`: the frame is as wide as the page and the table scrolls inside it, never the frame growing to the table.
    scroll: { width: "100%", borderWidth: 1, borderColor: colors.line, borderRadius: radii.card, backgroundColor: colors.ground },
    table: { position: "relative" },
    headSlot: { position: "relative" },
    headDragging: { backgroundColor: colors.surface3 },
    dragRule: { position: "absolute", top: 0, bottom: 0, width: 2, backgroundColor: colors.accent, zIndex: 4 },
    rowTall: { height: "auto" as unknown as number, minHeight: ROW_HEIGHT, alignItems: "stretch" },
    tall: { height: "auto" as unknown as number, minHeight: ROW_HEIGHT },
    // One line and its padding make ROW_HEIGHT exactly, the cell's own rule included.
    tallTop: { justifyContent: "flex-start", paddingTop: WRAP_PAD, paddingBottom: WRAP_PAD - 1 },
    header: { flexDirection: "row", height: 32, backgroundColor: colors.surface2, borderBottomWidth: 1, borderColor: colors.line },
    gutterHead: { width: GUTTER_MIN_WIDTH, borderRightWidth: 1, borderColor: colors.line, backgroundColor: colors.surface2 },
    gutterHeadMark: { alignItems: "flex-end", justifyContent: "center", paddingHorizontal: space.x2 },
    headCell: {
      width: COLUMN_WIDTH,
      // Fills its slot's full height, so the glyph and name sit on the header's centre line.
      flexGrow: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: space.x1,
      paddingHorizontal: space.x2,
      borderRightWidth: 1,
      borderColor: colors.line,
    },
    headName: { color: colors.text2, flexShrink: 1, fontWeight: "500" },
    addHead: { width: ADD_WIDTH, alignItems: "center", justifyContent: "center" },
    row: { flexDirection: "row", height: ROW_HEIGHT },
    rowHover: { backgroundColor: colors.chipFill },
    rowMenu: { backgroundColor: colors.accentDim },
    rowArmed: { backgroundColor: colors.critWash, boxShadow: `inset 0 0 0 1px ${colors.critBorder}` } as object,
    gutterHover: { backgroundColor: colors.surface3 },
    gutterArmed: { backgroundColor: colors.critWash, boxShadow: `inset 1px 1px 0 0 ${colors.critBorder}, inset 0 -1px 0 0 ${colors.critBorder}` } as object,
    handle: { width: 24, height: 20, borderRadius: radii.sm, alignItems: "center", justifyContent: "center" },
    handleMenu: { backgroundColor: colors.accent },
    handleArmed: { backgroundColor: colors.crit },
    handleText: { color: colors.text2, lineHeight: 14 },
    handleTextOn: { color: colors.ground },
    countNarrowed: { color: colors.accentText },
    gutter: {
      width: GUTTER_MIN_WIDTH,
      height: ROW_HEIGHT,
      paddingHorizontal: space.x2,
      alignItems: "flex-end",
      justifyContent: "center",
      borderRightWidth: 1,
      borderBottomWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.surface2,
    },
    gutterText: { color: colors.chromeMuted },
    cell: {
      width: COLUMN_WIDTH,
      height: ROW_HEIGHT,
      justifyContent: "center",
      paddingHorizontal: space.x2,
      borderRightWidth: 1,
      borderBottomWidth: 1,
      borderColor: colors.line,
      overflow: "visible",
    },
    // Wider than the page, the last column scrolls clear of the console's corner `+`.
    cornerClear: { paddingRight: CORNER_CLEAR },
    cellNumber: { alignItems: "flex-end" },
    // An open cell comment: an 8px triangle in the cell's top-right corner, in the comments' amber, as Google Sheets marks one.
    noteMark: {
      position: "absolute",
      top: 0,
      right: 0,
      width: 0,
      height: 0,
      borderTopWidth: 8,
      borderLeftWidth: 8,
      borderTopColor: colors.warn,
      borderLeftColor: "transparent",
    },
    editing: { overflow: "visible", zIndex: 2, backgroundColor: colors.ground, boxShadow: "0 6px 18px -6px rgba(0,0,0,.35)" } as object,
    addCell: { width: ADD_WIDTH, height: ROW_HEIGHT, borderBottomWidth: 1, borderColor: colors.line },
    empty: { color: colors.chromeMuted, padding: space.x3 },
    footer: {
      flexDirection: "row",
      height: 32,
      backgroundColor: colors.surface2,
      borderTopWidth: 1,
      borderColor: colors.line,
    },
    footCell: {
      width: COLUMN_WIDTH,
      height: 32,
      justifyContent: "center",
      paddingHorizontal: space.x2,
      borderRightWidth: 1,
      borderColor: colors.line,
    },
    footTouch: { height: FOOT_TOUCH },
    footCount: { color: colors.muted },
    footFigure: { color: colors.text2, fontVariant: ["tabular-nums"] },
    footKind: { color: colors.chromeMuted },
    calcHint: { color: colors.chromeMuted, opacity: 0.7 },
    calcHintIdle: { opacity: 0 },
  });
