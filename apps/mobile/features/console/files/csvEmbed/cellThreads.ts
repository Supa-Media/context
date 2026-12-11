/**
 * Comments on the cells of a ```csv block, the way a .csv sheet's cells take them (Dev, 2026-12-11: "I cant
 * edit the text normally or comment on a cell"; mock approved the same day, artboard step 3 and 5).
 *
 * The threads live in the block's own text, in the hidden `comments:comments` column the sheet keeps them in
 * (`../sheet/cellNotes.ts`), so a thread moves with its row, travels with the note, and is never drawn. Every
 * write here is that module's text-to-text change applied to the fence's body, written back as its smallest
 * change (`minimalChange`), so a comment never retypes the cells around it.
 *
 * What is open (a thread on a cell, or a comment being started there) is one state field, read by the card
 * on a wide pane (`cellCard.ts`) and the phone's sheet (`cellSheet.ts`); the corner marks and the keys that
 * open a thread are `cellMarks.ts`.
 *
 * Tex answers in a cell's thread as it does in a note's: an "@Tex" in a message starts a run with the cell's
 * value as its words. Its answer is written into the thread. A block is part of a note, not a sheet file, so
 * the run is a note's run, and nothing it says changes a cell.
 */

import { StateEffect, StateField, type EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { CommentThread } from "@context/shared/src/comments.cjs";
import { parseHeaderCell, parseSheet } from "../../../../../mcp/src/sheets/csv.js";
import { commentHost } from "../comments/extension";
import { TEX_AUTHOR, texInNoteHost, type NoteRunRequest } from "../comments/tex/contract";
import { shouldAskTex, type TexRunLive } from "../comments/tex/runner";
import { addCellThread, addToCellThread, cellThreadsOf, deleteCellComment, threadById, type CellThread } from "../sheet/cellNotes";
import { readCellRun } from "../sheet/cellTexRun";
import { csvFenceAt, csvRecords, safeToRewrite } from "./csvGrid";
import { minimalChange } from "./csvPlans";
import { csvFences } from "./fence";

/** The thread open on a block's cell, or a comment being started there (`thread` null). */
export interface OpenCsvCell {
  /** Where the block's fence starts: mapped through every edit, so it follows the block. */
  fence: number;
  /** The cell's row, as the file holds it (from 0, the header not counted). */
  row: number;
  /** The cell's column, by name. */
  column: string;
  thread: string | null;
  /** What a new comment starts with: "@Tex " from ⌘L or the Tex button, else "". */
  prefill: string;
}

export const openCsvCell = StateEffect.define<OpenCsvCell | null>();

/** Tex's run on a thread: its live state, or null when it has finished. */
export const setCsvRun = StateEffect.define<{ thread: string; run: TexRunLive | null }>();

export const csvCellUi = StateField.define<OpenCsvCell | null>({
  create: () => null,
  update(value, tr) {
    let next = value;
    if (next !== null && tr.docChanged) next = { ...next, fence: tr.changes.mapPos(next.fence, 1) };
    for (const effect of tr.effects) if (effect.is(openCsvCell)) next = effect.value;
    // A block that is gone, or a thread deleted under the card, closes it.
    if (next !== null && tr.docChanged) {
      if (csvFenceAt(tr.state, next.fence) === null) return null;
      if (next.thread !== null && threadById(fenceThreads(tr.state, next.fence), next.thread) === null) return null;
    }
    return next;
  },
});

export const csvCellRuns = StateField.define<ReadonlyMap<string, TexRunLive>>({
  create: () => new Map(),
  update(value, tr) {
    let next = value;
    for (const effect of tr.effects) {
      if (!effect.is(setCsvRun)) continue;
      const map = new Map(next);
      if (effect.value.run === null) map.delete(effect.value.thread);
      else map.set(effect.value.thread, effect.value.run);
      next = map;
    }
    return next;
  },
});

/** The last few bodies read, so marks drawn on every update do not parse an unchanged block again. */
const parsed = new Map<string, CellThread[]>();
const PARSED_KEPT = 8;

function threadsOfBody(body: string): CellThread[] {
  const hit = parsed.get(body);
  if (hit !== undefined) return hit;
  const threads = cellThreadsOf(parseSheet(body) as unknown as Parameters<typeof cellThreadsOf>[0]);
  parsed.set(body, threads);
  if (parsed.size > PARSED_KEPT) parsed.delete(parsed.keys().next().value as string);
  return threads;
}

/** The block's body now, or null when no closed csv fence starts at `fence`. */
function bodyAt(state: EditorState, fence: number): { body: string; from: number } | null {
  const range = csvFenceAt(state, fence);
  if (range === null) return null;
  return { body: state.doc.sliceString(range.bodyFrom, range.bodyTo), from: range.bodyFrom };
}

/** Every thread in the block at `fence`, in file order. */
export function fenceThreads(state: EditorState, fence: number): CellThread[] {
  const at = bodyAt(state, fence);
  return at === null ? [] : threadsOfBody(at.body);
}

/** A cell's value as the file holds it, for a sheet's title and Tex's question. */
export function cellValue(state: EditorState, fence: number, row: number, column: string): string {
  const at = bodyAt(state, fence);
  if (at === null) return "";
  const [head, ...rows] = csvRecords(at.body, 0);
  const index = (head ?? []).findIndex((field) => (parseHeaderCell(field.value) as { name: string }).name === column);
  return index < 0 ? "" : (rows[row]?.[index]?.value ?? "");
}

/** "Cost · row 3": where a thread is, in the card's header and the sheet's. */
export function cellContext(open: { row: number; column: string }): string {
  return `${open.column} · row ${open.row + 1}`;
}

/** Whether this editor can write a comment on a block's cell. */
export function canCommentOnCells(state: EditorState): boolean {
  return !state.readOnly && state.facet(commentHost).author() !== null;
}

type Edit = { text?: string; error?: string };

/** Apply one text-to-text change to the block at `fence`, as its smallest change. Returns an error to show, or null. */
function writeBody(view: EditorView, fence: number, edit: (body: string) => Edit, effects: StateEffect<unknown>[] = []): string | null {
  const at = bodyAt(view.state, fence);
  if (at === null) return "That table is gone.";
  if (!safeToRewrite(at.body)) return "This table can't take comments until its text is fixed.";
  const done = edit(at.body);
  if (done.error !== undefined || done.text === undefined) return done.error ?? "That comment could not be written.";
  const change = minimalChange(at.body, done.text, at.from);
  view.dispatch({ changes: change ?? [], effects, userEvent: "input.comment" });
  return null;
}

/** Open a cell's thread (its newest open one, else its newest), or start a comment there. False when there is nothing to do. */
export function openCell(view: EditorView, fence: number, row: number, column: string, tex: boolean): boolean {
  const state = view.state;
  const threads = fenceThreads(state, fence).filter((t) => t.row === row && t.column === column);
  const live = [...threads].reverse().find((t) => t.thread.status === "open") ?? null;
  if (live === null && !canCommentOnCells(state)) return false;
  const prefill = tex && live === null && state.facet(texInNoteHost) !== null ? "@Tex " : "";
  view.dispatch({ effects: openCsvCell.of({ fence, row, column, thread: live?.thread.id ?? null, prefill }) });
  return true;
}

/** Write a message on the open cell: a new thread, or a reply. Returns an error to show, or null. */
export function sendOnCell(view: EditorView, body: string): string | null {
  const open = view.state.field(csvCellUi);
  if (open === null) return "Nothing is open to comment on.";
  const author = view.state.facet(commentHost).author();
  if (author === null || view.state.readOnly) return "Sign in to comment.";
  const before = open.thread === null ? null : (threadById(fenceThreads(view.state, open.fence), open.thread)?.thread ?? null);
  let thread = open.thread;
  const error = writeBody(view, open.fence, (text) => {
    if (thread !== null) return addToCellThread(text, thread, "comment", author, body);
    const added = addCellThread(text, { row: open.row, column: open.column }, author, body);
    if ("error" in added) return { error: added.error };
    thread = added.thread;
    return { text: added.text };
  });
  if (error !== null || thread === null) return error;
  if (open.thread === null) view.dispatch({ effects: openCsvCell.of({ ...open, fence: view.state.field(csvCellUi)?.fence ?? open.fence, thread, prefill: "" }) });
  if (view.state.facet(texInNoteHost) !== null && shouldAskTex(before, body)) startCellRun(view, thread, body);
  return null;
}

/** Resolve or reopen a thread on the open cell's block. */
export function resolveOnCell(view: EditorView, thread: string, resolve: boolean): string | null {
  const open = view.state.field(csvCellUi);
  const author = view.state.facet(commentHost).author();
  if (open === null || author === null) return "Sign in to comment.";
  return writeBody(view, open.fence, (text) => addToCellThread(text, thread, resolve ? "resolved" : "reopened", author));
}

/** Delete one comment, or the thread with its first. */
export function removeOnCell(view: EditorView, thread: string, index: number, seen: CommentThread["events"][number]): string | null {
  const open = view.state.field(csvCellUi);
  if (open === null) return "That thread is gone.";
  return writeBody(view, open.fence, (text) => deleteCellComment(text, thread, index, seen), index === 0 ? [openCsvCell.of(null)] : []);
}

/** The block that holds `thread` now, wherever it has moved. */
function fenceOfThread(state: EditorState, thread: string): number | null {
  for (const fence of csvFences(state, 0, false).concat(csvFences(state, 0, true))) {
    if (threadById(fenceThreads(state, fence.from), thread) !== null) return fence.from;
  }
  return null;
}

/** Each editor's runs going, by thread, so a new message stops the one before it. */
const controllers = new WeakMap<EditorView, Map<string, AbortController>>();

/** Start Tex on `thread` for `ask`, already written to it; its answer lands in the thread as Tex's message. */
function startCellRun(view: EditorView, thread: string, ask: string): void {
  const host = view.state.facet(texInNoteHost);
  const note = host?.note() ?? null;
  const fence = fenceOfThread(view.state, thread);
  if (host === null || note === null || fence === null) return;
  const found = threadById(fenceThreads(view.state, fence), thread);
  if (found === null) return;
  const runs = controllers.get(view) ?? new Map<string, AbortController>();
  controllers.set(view, runs);
  runs.get(thread)?.abort();
  const controller = new AbortController();
  runs.set(thread, controller);
  const say = (run: TexRunLive | null) => {
    if (runs.get(thread) === controller || run === null) view.dispatch({ effects: setCsvRun.of({ thread, run }) });
  };
  say({ thread, label: "Reading", steps: [], typing: null, error: null });
  host.onRunning?.(true);
  const value = cellValue(view.state, fence, found.row, found.column);
  const request: NoteRunRequest = {
    workspace: note.workspace,
    noteId: note.noteId,
    path: note.path,
    thread,
    anchor: { text: value.slice(0, 20_000), before: `${cellContext(found)} of a csv table: `, after: "" },
    ask: ask
      .replace(/(^|\s)@tex\b/gi, "$1")
      .replace(/\s{2,}/g, " ")
      .trim(),
    history: found.thread.events.filter((e) => e.kind === "comment").map((e) => ({ who: e.author, body: e.text })).slice(-20),
    pending: null,
  };
  void readCellRun(host, request, controller.signal, (label) => say({ thread, label, steps: [], typing: null, error: null })).then((outcome) => {
    if (runs.get(thread) !== controller) return;
    runs.delete(thread);
    if (runs.size === 0) host.onRunning?.(false);
    if ("error" in outcome) {
      say({ thread, label: "", steps: [], typing: null, error: outcome.error });
      return;
    }
    const where = fenceOfThread(view.state, thread);
    const error =
      where === null ? "That thread is gone." : writeBody(view, where, (text) => addToCellThread(text, thread, "comment", TEX_AUTHOR, outcome.answer));
    say(error === null ? null : { thread, label: "", steps: [], typing: null, error });
    if (outcome.runId !== null) host.onRunDone?.(outcome.runId);
  });
}
