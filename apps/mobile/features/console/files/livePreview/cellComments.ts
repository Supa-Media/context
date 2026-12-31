/**
 * Comments inside a pipe table's cell, as text: which characters of the cell are a comment's hidden markers, what the
 * cell is typed in as without them, and how an edit is written back around them.
 *
 * A cell being typed in shows its own Markdown. The markers (`<!--c:k7f2-->`) are not something a person wrote or
 * should meet there, so they are left out, and every offset in the cell maps back to a place in the note. Pure: no
 * DOM, so `__tests__/tableCellComments.test.ts` can check the characters. The selection is `../comments/cellSelection.ts`.
 */

import type { EditorState, TransactionSpec } from "@codemirror/state";
import { commentHighlights, commentsParsed, type CommentHighlight } from "../comments/state";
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

/** One stretch of a cell's text rewritten: `from` to `to` of the old text gives way to `insert`. */
interface Rewrite {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}

/** What is never cut in half: an escape with what it escapes, and a character of two code units (an emoji). Spelled out, as the app's build breaks `[\s\S]` with the `u` flag. */
const units = (text: string): string[] => text.match(/\\?[\uD800-\uDBFF][\uDC00-\uDFFF]|\\[\s\S]|[\s\S]/g) ?? [];

/**
 * What changed between two texts of a cell. One stretch, from the first difference to the last; except that marks put
 * around words, or taken from around them, are the two marks, so words made bold are not words written again.
 */
function rewrites(old: string, next: string): Rewrite[] {
  if (old === next) return [];
  const was = units(old);
  const now = units(next);
  const room = Math.min(was.length, now.length);
  let head = 0;
  while (head < room && was[head] === now[head]) head += 1;
  let tail = 0;
  while (tail < room - head && was[was.length - 1 - tail] === now[now.length - 1 - tail]) tail += 1;
  const from = was.slice(0, head).join("").length;
  const cut = was.slice(head, was.length - tail).join("");
  const insert = now.slice(head, now.length - tail).join("");
  const to = from + cut.length;
  if (cut !== "" && insert !== "") {
    const around = insert.indexOf(cut);
    if (around !== -1) {
      return [
        { from, to: from, insert: insert.slice(0, around) },
        { from: to, to, insert: insert.slice(around + cut.length) },
      ].filter((one) => one.insert !== "");
    }
    const within = cut.indexOf(insert);
    if (within !== -1) {
      return [
        { from, to: from + within, insert: "" },
        { from: from + within + insert.length, to, insert: "" },
      ].filter((one) => one.to > one.from);
    }
  }
  return [{ from, to, insert }];
}

/**
 * One cell's text replaced by what was typed, with its comments kept on their words.
 *
 * The note ends up as `planCellEdit` would leave it, but only the characters that changed are written: the markers of
 * a comment stay where they are, and so does a comment somebody is still writing, here or on another device. Words
 * deleted whole take their markers with them, which leaves the thread saying its text was deleted, as it does anywhere
 * else in a note.
 */
export function planCommentedCellEdit(state: EditorState, span: CellSpan, typed: string): TransactionSpec | null {
  if (state.readOnly) return null;
  const markers = markersIn(state, span);
  if (markers.length === 0) {
    if (span.from < 0 || span.to > state.doc.length || span.to < span.from) return null;
    const encoded = encodeCellInput(typed);
    const changes = rewrites(state.doc.sliceString(span.from, span.to), encoded === "" ? "  " : ` ${encoded} `);
    return changes.length === 0 ? null : { changes: changes.map((one) => ({ ...one, from: span.from + one.from, to: span.from + one.to })) };
  }
  const { text, at, start } = cellText(state, span);
  const next = encodeCellInput(typed);
  const edits = rewrites(text, next);
  if (edits.length === 0) return null;

  const anchors = [...(state.field(commentsParsed, false)?.anchors.values() ?? [])].filter((one) => one.openStart >= span.from && one.closeEnd <= span.to);
  const closes = anchors.map((one) => ({ from: one.to, to: one.closeEnd })).sort((a, b) => a.from - b.from);

  /** Where in the note new text goes, `index` characters into the cell's. */
  const placeOf = (index: number, insert: string): number => {
    if (text === "") return start;
    if (index > 0) {
      // Straight after the character before it, so a commented word being retyped stays commented; a new word after it does not.
      let into = at[index - 1]! + 1;
      if (/^\s/.test(insert) || edits.length > 1) for (const close of closes) if (close.from === into) into = close.to;
      return into;
    }
    let into = at[0]!;
    for (const marker of [...markers].reverse()) if (marker.to === into) into = marker.from;
    return into;
  };

  const gone = new Set<number>();
  const changes: { from: number; to: number; insert: string }[] = [];
  const written: number[] = [];
  for (const { from, to, insert } of edits) {
    const cut = at.slice(from, to);
    for (const pos of cut) {
      gone.add(pos);
      changes.push({ from: pos, to: pos + 1, insert: "" });
    }
    if (insert === "") continue;
    const into = cut.length > 0 ? cut[0]! : placeOf(from, insert);
    written.push(into);
    changes.push({ from: into, to: into, insert });
  }
  let left = markers.length;
  for (const anchor of anchors) {
    const words = at.filter((pos) => pos >= anchor.from && pos < anchor.to);
    const kept = words.length === 0 || words.some((pos) => !gone.has(pos)) || written.some((into) => into >= anchor.from && into <= anchor.to);
    if (kept) continue;
    left -= 2;
    changes.push({ from: anchor.openStart, to: anchor.from, insert: "" }, { from: anchor.to, to: anchor.closeEnd, insert: "" });
  }
  // An emptied cell with nothing left in it is written as every other empty cell is.
  if (next === "" && left === 0) return planCellEdit(state, span, "");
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
