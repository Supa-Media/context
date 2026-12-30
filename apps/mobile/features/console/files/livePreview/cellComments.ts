/**
 * Comments inside a pipe table's cell, as text: which characters of the cell are a comment's hidden markers, what the
 * cell is typed in as without them, and how an edit is written back around them.
 *
 * A cell being typed in shows its own Markdown. The markers (`<!--c:k7f2-->`) are not something a person wrote or
 * should meet there, so they are left out, and every offset in the cell maps back to a place in the note. Pure: no
 * DOM, so `__tests__/tableCellComments.test.ts` can check the characters. The selection is `../comments/cellSelection.ts`.
 */

import type { EditorState, TransactionSpec } from "@codemirror/state";
import { commentHighlights, commentUi, commentsParsed, type CommentHighlight } from "../comments/state";
import { encodeCellInput, planCellEdit, type CellSpan } from "../tableEdit";

/** The comments drawn in one table: what is highlighted, the markers that are not drawn, and a key for `eq`. */
export interface TableComments {
  readonly highlights: readonly CommentHighlight[];
  readonly markers: ReadonlyArray<{ from: number; to: number }>;
  readonly key: string;
}

function markersIn(state: EditorState, span: CellSpan): { from: number; to: number }[] {
  const markers = state.field(commentsParsed, false)?.markers ?? [];
  return markers.filter((marker) => marker.from >= span.from && marker.to <= span.to).sort((a, b) => a.from - b.from);
}

export function tableComments(state: EditorState, table: CellSpan): TableComments {
  const highlights = commentHighlights(state).filter((one) => one.from <= table.to && one.to >= table.from);
  return {
    highlights,
    markers: markersIn(state, table),
    // From the table's start: an edit above the table moves every offset and changes nothing drawn.
    key: highlights.map((one) => `${one.id ?? ""}:${one.from - table.from}:${one.to - table.from}:${one.className}`).join("|"),
  };
}

/** A cell as it is typed in, and where each of its characters is in the note. */
interface CellText {
  readonly text: string;
  readonly at: readonly number[];
  /** Where text goes in a cell with none. */
  readonly start: number;
}

function cellText(state: EditorState, span: CellSpan): CellText {
  const markers = markersIn(state, span);
  const raw = state.doc.sliceString(span.from, span.to);
  let text = "";
  const at: number[] = [];
  let next = 0;
  for (let pos = span.from; pos < span.to; pos += 1) {
    while (next < markers.length && markers[next]!.to <= pos) next += 1;
    const marker = markers[next];
    if (marker !== undefined && pos >= marker.from) continue;
    text += raw[pos - span.from];
    at.push(pos);
  }
  const lead = text.length - text.trimStart().length;
  const kept = text.trim();
  return {
    text: kept,
    at: at.slice(lead, lead + kept.length),
    start: markers[0]?.from ?? Math.min(span.from + 1, span.to),
  };
}

/** What a focused cell shows: its Markdown, without the comment markers. */
export function cellSource(state: EditorState, span: CellSpan): string {
  return cellText(state, span).text;
}

/** The parts of that source that are commented on, as offsets into it. */
export function cellSourceHighlights(state: EditorState, span: CellSpan): CommentHighlight[] {
  const { at } = cellText(state, span);
  return commentHighlights(state).flatMap((one) => {
    const from = at.findIndex((pos) => pos >= one.from);
    const to = at.filter((pos) => pos < one.to).length;
    return from === -1 || to <= from ? [] : [{ ...one, from, to }];
  });
}

/** What a comment must not be put in the middle of: an escape, a line break, an entity, a link between notes. */
const WHOLE_RE = /\\.|<br\s*\/?>|&#?\w+;|!?\[\[[^[\]]*\]\]/gi;

/**
 * The note's range for characters `from` to `to` of what the cell holds on screen. Null when the cell and the note
 * do not say the same thing, so a comment is never put on other words than the ones that were selected.
 */
export function cellRangeOf(state: EditorState, span: CellSpan, shown: string, from: number, to: number): CellSpan | null {
  const { text, at, start } = cellText(state, span);
  if (encodeCellInput(shown) !== text) return null;
  // As the note has it: a `|` typed in a cell is `\|` in the file, and the spaces at either end are padding.
  const offset = (index: number) => Math.min(text.length, encodeCellInput(`${shown.slice(0, index)}.`).length - 1);
  let first = offset(from);
  let last = offset(to);
  for (const found of text.matchAll(WHOLE_RE)) {
    const end = found.index + found[0].length;
    const point = first === last;
    if (first > found.index && first < end) first = point ? end : found.index;
    if (last > found.index && last < end) last = end;
  }
  const before = (index: number) => (index < text.length ? at[index]! : index > 0 ? at[index - 1]! + 1 : start);
  if (first >= last) return { from: before(first), to: before(first) };
  return { from: at[first]!, to: at[last - 1]! + 1 };
}

/**
 * One cell's text replaced by what was typed, with its comments kept on their words.
 *
 * Without a comment in the cell, or one being written, this is `planCellEdit`. With one, only the characters that changed are written, so
 * the markers stay where they are. Words deleted whole take their markers with them, which leaves the thread saying
 * its text was deleted, as it does anywhere else in a note.
 */
export function planCommentedCellEdit(state: EditorState, span: CellSpan, typed: string): TransactionSpec | null {
  const markers = markersIn(state, span);
  const draft = state.field(commentUi, false)?.draft ?? null;
  // A comment being written has no markers yet, and a cell written whole would take its words from under it.
  const drafting = draft !== null && draft.from >= span.from && draft.to <= span.to;
  if (markers.length === 0 && !drafting) return planCellEdit(state, span, typed);
  if (state.readOnly) return null;
  const { text, at, start } = cellText(state, span);
  const next = encodeCellInput(typed);
  if (next === text) return null;

  let head = 0;
  while (head < text.length && head < next.length && text[head] === next[head]) head += 1;
  let tail = 0;
  while (tail < text.length - head && tail < next.length - head && text[text.length - 1 - tail] === next[next.length - 1 - tail]) tail += 1;
  const cut = at.slice(head, text.length - tail);
  const insert = next.slice(head, next.length - tail);

  let into: number;
  if (cut.length > 0) into = cut[0]!;
  else if (text === "") into = start;
  else if (head > 0) {
    // Straight after the character before it, so a commented word being retyped stays commented; a new word after it does not.
    into = at[head - 1]! + 1;
    if (/^\s/.test(insert)) for (const marker of markers) if (marker.from === into) into = marker.to;
  } else {
    into = at[0]!;
    for (const marker of [...markers].reverse()) if (marker.to === into) into = marker.from;
  }

  const gone = new Set(cut);
  const changes = cut.map((pos) => ({ from: pos, to: pos + 1, insert: "" }));
  let left = markers.length;
  for (const anchor of state.field(commentsParsed, false)?.anchors.values() ?? []) {
    if (anchor.openStart < span.from || anchor.closeEnd > span.to) continue;
    const words = at.filter((pos) => pos >= anchor.from && pos < anchor.to);
    const kept = words.length === 0 || words.some((pos) => !gone.has(pos)) || (insert !== "" && into >= anchor.from && into <= anchor.to);
    if (kept) continue;
    left -= 2;
    changes.push({ from: anchor.openStart, to: anchor.from, insert: "" }, { from: anchor.to, to: anchor.closeEnd, insert: "" });
  }
  // An emptied cell with nothing left in it is written as every other empty cell is.
  if (next === "" && left === 0) return planCellEdit(state, span, "");
  if (insert !== "") changes.push({ from: into, to: into, insert });
  // The space every written cell ends with. Without it a `\` typed last escapes the `|` that closes the cell.
  if (!/\s$/.test(state.doc.sliceString(span.from, span.to))) changes.push({ from: span.to, to: span.to, insert: " " });
  return { changes };
}

/** Text a model wrote, as characters that can go in a cell: a line break or a bare `|` would end the row or the cell. */
export function textForCell(text: string): string {
  const cell = text.replace(/\r?\n/g, "<br>").replace(/\\[\s\S]|\|/g, (found) => (found === "|" ? "\\|" : found));
  // A lone `\` at the end would escape the `|` that closes the cell.
  return /(?:^|[^\\])(?:\\\\)*\\$/.test(cell) ? `${cell} ` : cell;
}
