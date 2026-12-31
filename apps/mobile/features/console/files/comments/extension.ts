/**
 * Comments in the editor: the anchors drawn as highlights, the markers and the
 * `comments` block kept out of sight, and the commands that add to the log.
 *
 * The file is the source of truth (`packages/shared/src/comments.cjs`), so
 * everything here is a view of the document plus a little UI state — which
 * thread is active, whether a new comment is being written, whether resolved
 * threads are shown. Every action is an ordinary transaction on the document:
 * a new thread is two marker insertions and a block insertion, a reply is one
 * line. That means comments travel through the same collaboration binding,
 * autosave and undo history as typing does, with nothing of their own to keep
 * in sync.
 *
 * ## Why the markers are atomic and the block is a block replacement
 *
 * `<!--c:k7f2-->` is plumbing a person should never place a caret inside:
 * half-deleting one detaches a comment. So the markers are replaced by nothing
 * and registered as atomic ranges, which makes arrows and backspace step over
 * them as one unit. The block at the end is replaced the same way frontmatter
 * is (`livePreview/frontmatter.ts`), but without the reveal-on-caret rule: the
 * margin is where the threads are read and written, and a block of log lines
 * appearing under the note when the caret reaches the end would be the raw
 * form of something the margin already draws.
 *
 * The thread itself is drawn by `popover.ts` (wide panes) or `sheet.ts`
 * (phones); the Comment and Tex buttons above a selection are `seltool.ts`.
 */

import { Facet, Prec, StateEffect, StateField, type EditorState, type Extension, type Range, type TransactionSpec } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, keymap, type DecorationSet } from "@codemirror/view";
import { mayDelete } from "./model";
import { cellAt, cellComments } from "./cellSelection";
import {
  TEX_PREFILL,
  cellRange,
  menuRange,
  commentHighlights,
  commentHost,
  commentUi,
  commentsParsed,
  setActiveThread,
  setDraft,
  type CommentHost,
} from "./state";
import {
  addThread,
  appendEvent,
  deleteComment,
  type CommentChange,
  type CommentEvent,
  type CommentThread,
  type CommentsBlock,
} from "@context/shared/src/comments.cjs";

export * from "./state";

/** The lines the block occupies, plus the blank lines just above it. */
export function hiddenBlockRange(state: EditorState, block: CommentsBlock): { from: number; to: number } {
  const doc = state.doc;
  let first = doc.lineAt(block.start);
  while (first.number > 1) {
    const above = doc.line(first.number - 1);
    if (above.text.trim() !== "") break;
    first = above;
  }
  const last = doc.lineAt(Math.max(block.start, block.end - 1));
  return { from: first.from, to: last.to };
}

/** The ✦ that marks a point comment in the text. `id` is its thread, or "" for a draft. */
class PointWidget extends WidgetType {
  constructor(
    private readonly id: string,
    private readonly active: boolean,
  ) {
    super();
  }

  eq(other: PointWidget): boolean {
    return other.id === this.id && other.active === this.active;
  }

  toDOM(): HTMLElement {
    const node = document.createElement("span");
    node.className = this.active ? "cm-cmt-point cm-cmt-point-active" : "cm-cmt-point";
    node.textContent = "✦";
    node.setAttribute("aria-hidden", "true");
    if (this.id) node.setAttribute("data-comment", this.id);
    return node;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

const hideMarker = Decoration.replace({});
const hideBlock = Decoration.replace({ block: true });

function build(state: EditorState): { all: DecorationSet; atomic: DecorationSet } {
  const parsed = state.field(commentsParsed);
  const ui = state.field(commentUi);
  const ranges: Range<Decoration>[] = [];
  const atomic: Range<Decoration>[] = [];
  const hidden = parsed.block === null ? null : hiddenBlockRange(state, parsed.block);
  for (const { id, from, to, className } of commentHighlights(state)) {
    if (from === to) {
      // A point (⌘L at a bare caret): nothing to highlight, so a ✦ where it was started.
      ranges.push(Decoration.widget({ widget: new PointWidget(id ?? "", id === null || ui.active === id), side: -1 }).range(from));
      continue;
    }
    ranges.push(Decoration.mark({ class: className, attributes: id === null ? {} : { "data-comment": id } }).range(from, to));
  }
  for (const marker of parsed.markers) {
    if (hidden !== null && marker.from >= hidden.from && marker.to <= hidden.to) continue;
    const range = hideMarker.range(marker.from, marker.to);
    ranges.push(range);
    atomic.push(range);
  }
  if (hidden !== null) {
    // The block is hidden whole, with no "Show resolved" line in its place: a resolved thread stays in the file and in
    // the comment list, and the note itself stays clean (Dev2, 2026-11-21 roast: "no need for that either").
    const range = hideBlock.range(hidden.from, hidden.to);
    ranges.push(range);
    atomic.push(range);
  }
  return { all: Decoration.set(ranges, true), atomic: Decoration.set(atomic, true) };
}

const commentDecorations = StateField.define<{ all: DecorationSet; atomic: DecorationSet }>({
  create: build,
  update(value, tr) {
    const uiChanged = tr.startState.field(commentUi) !== tr.state.field(commentUi);
    return tr.docChanged || uiChanged ? build(tr.state) : value;
  },
  provide: (field) => [
    EditorView.decorations.from(field, (value) => value.all),
    EditorView.atomicRanges.of((view) => view.state.field(field).atomic),
  ],
});

/* -------------------------------------------------------------------------- */
/*                                  commands                                  */
/* -------------------------------------------------------------------------- */

function specFor(changes: readonly CommentChange[], effects: StateEffect<unknown>[]): TransactionSpec {
  // In document order: CodeMirror reads every change against the original
  // text, and equal positions keep the order the format gave them.
  const sorted = [...changes].map((change, index) => ({ change, index })).sort((a, b) => a.change.from - b.change.from || a.index - b.index);
  return { changes: sorted.map(({ change }) => change), effects, userEvent: "input.comment" };
}

/** Whether this editor can take a new comment or a reply at all. */
export function canComment(state: EditorState): boolean {
  return !state.readOnly && state.facet(commentHost).author() !== null;
}

/** Start writing a comment on the selection, a table cell's included. False when there is nothing to comment on. */
export function startComment(view: EditorView): boolean {
  return startCommentOn(view, view.state.field(cellRange) ?? view.state.selection.main);
}

/**
 * Start a Tex comment (⌘L): on the selection's words, or at a bare caret as a
 * point, with "@Tex " already written. False when nobody can comment here or
 * the selection is only whitespace.
 */
export function startTexComment(view: EditorView): boolean {
  return startTexCommentOn(view, view.state.field(cellRange) ?? view.state.selection.main);
}

/** The same on `range`, which a table's cell gives for its own caret. */
export function startTexCommentOn(view: EditorView, { from, to }: { from: number; to: number }): boolean {
  if (!canComment(view.state)) return false;
  if (from === to) {
    const block = view.state.field(commentsParsed).block;
    if (block !== null && from >= block.start) return false;
    openDraft(view, { from, to: from }, TEX_PREFILL);
    return true;
  }
  const range = wordsRange(view.state.sliceDoc(from, to), from, to);
  if (range === null) return false;
  openDraft(view, range, TEX_PREFILL);
  return true;
}

/**
 * Open the card on `range`. A cell is let go of first: the one being typed in is never redrawn, so its words would
 * stay unmarked while the comment on them is written.
 */
function openDraft(view: EditorView, range: { from: number; to: number }, prefill?: string): void {
  const cell = cellAt(view, range.from);
  cell?.cell.blur();
  view.dispatch({ effects: setDraft.of({ ...range, ...(prefill === undefined ? {} : { prefill }), ...(cell === null ? {} : { cell: true }) }) });
}

/** The `[from, to)` of a selection without its leading and trailing whitespace, or null when that is nothing. */
function wordsRange(text: string, from: number, to: number): { from: number; to: number } | null {
  const lead = text.length - text.trimStart().length;
  const trail = text.length - text.trimEnd().length;
  if (to - trail <= from + lead) return null;
  return { from: from + lead, to: to - trail };
}

/**
 * Start writing a comment on `range`, which a touch chip remembers from the
 * moment it was pressed: on a phone the tap that reaches the chip can move or
 * collapse the selection before the click arrives.
 */
export function startCommentOn(view: EditorView, { from, to }: { from: number; to: number }): boolean {
  if (!canComment(view.state)) return false;
  const length = view.state.doc.length;
  if (from < 0 || to > length || from >= to) return false;
  const range = wordsRange(view.state.sliceDoc(from, to), from, to);
  if (range === null) return false;
  openDraft(view, range);
  return true;
}

/**
 * The selection a Comment chip would offer to comment on, or null when there
 * is no chip: nobody can comment here, nothing is selected, the selection is
 * only whitespace or inside the comments block, or a comment is already being
 * written. The margin's chip and the phone's floating chip both ask this.
 */
export function commentableSelection(state: EditorState): { from: number; to: number } | null {
  if (!canComment(state) || state.field(commentUi).draft !== null) return null;
  const { from, to } = state.field(cellRange) ?? state.selection.main;
  if (from === to || state.sliceDoc(from, to).trim() === "") return null;
  const block = state.field(commentsParsed).block;
  if (block !== null && to > block.start) return null;
  return { from, to };
}

/** The transaction that turns the draft into a thread, or the reason it cannot. */
export function draftTransaction(state: EditorState, body: string): TransactionSpec | { error: string } {
  const ui = state.field(commentUi);
  const author = state.facet(commentHost).author();
  if (ui.draft === null || author === null || state.readOnly) return { error: "This note can't take comments here." };
  const result = addThread(state.doc.toString(), { from: ui.draft.from, to: ui.draft.to, author, body, point: ui.draft.from === ui.draft.to });
  if (result.error !== undefined) return { error: result.error };
  // The caret goes to the end of the words just commented on, past the closing
  // marker, so the selection that asked for the comment does not linger and
  // offer to comment on the same words again.
  // A cell's words leave the note's caret where it is: inside the table it would turn the table into its pipes.
  const spec = specFor(result.changes, [setDraft.of(null), setActiveThread.of(result.id)]);
  if (ui.draft.cell === true) return spec;
  const after = ui.draft.to + result.changes.filter((c) => c.from <= ui.draft!.to).reduce((sum, c) => sum + c.insert.length, 0);
  return { ...spec, selection: { anchor: after } };
}

/** The transaction that replies to, resolves or reopens a thread, or the reason it cannot. */
export function threadTransaction(
  state: EditorState,
  thread: string,
  kind: "comment" | "resolved" | "reopened",
  body?: string,
): TransactionSpec | { error: string } {
  const author = state.facet(commentHost).author();
  if (author === null || state.readOnly) return { error: "This note can't take comments here." };
  const result = appendEvent(state.doc.toString(), { thread, kind, author, body });
  if (result.error !== undefined) return { error: result.error };
  return specFor(result.changes, kind === "resolved" ? [setActiveThread.of(null)] : []);
}

/** Whether this viewer may delete `event`, the thread's comment it was given as. */
export function canDeleteComment(state: EditorState, event: CommentEvent): boolean {
  if (!canComment(state)) return false;
  const host = state.facet(commentHost);
  return mayDelete(event.author, host.author(), host.moderator?.() ?? false);
}

/**
 * The transaction that deletes a thread's `index`th comment (0 deletes the
 * thread), or the reason it cannot. The comment is named by what the viewer
 * saw, so one that changed under them is refused rather than guessed at.
 */
export function deleteTransaction(state: EditorState, thread: string, index: number, seen: CommentEvent): TransactionSpec | { error: string } {
  if (!canDeleteComment(state, seen)) return { error: "You can only delete your own comments." };
  const result = deleteComment(state.doc.toString(), { thread, index, expect: { at: seen.at, author: seen.author } });
  if (result.error !== undefined) return { error: result.error };
  const ui = state.field(commentUi);
  return specFor(result.changes, index === 0 && ui.active === thread ? [setActiveThread.of(null)] : []);
}

function run(view: EditorView, spec: TransactionSpec | { error: string }): string | null {
  if ("error" in spec && typeof spec.error === "string") return spec.error;
  view.dispatch(spec as TransactionSpec);
  return null;
}

/** Turn the draft into a thread. Returns an error to show, or null when it was added. */
export function submitDraft(view: EditorView, body: string): string | null {
  return run(view, draftTransaction(view.state, body));
}

/**
 * Who hears of a comment somebody sent, after it is written: Tex in the note
 * (`tex/runner.ts`) answers one that names it. Both the card and the phone's
 * sheet send through `sendComment`, so a reply from either reaches Tex.
 */
export type CommentSent = (view: EditorView, sent: { thread: string; before: CommentThread | null; body: string }) => void;
export const commentSent = Facet.define<CommentSent>();

/** Send a comment: a new thread from the draft, or a reply on `thread`. Returns an error to show, or null. */
export function sendComment(view: EditorView, thread: string | null, body: string): string | null {
  const before = thread === null ? null : (view.state.field(commentsParsed).threads.find((one) => one.id === thread) ?? null);
  const error = thread === null ? submitDraft(view, body) : addToThread(view, thread, "comment", body);
  if (error !== null) return error;
  const id = thread ?? view.state.field(commentUi).active;
  if (id !== null) for (const listener of view.state.facet(commentSent)) listener(view, { thread: id, before, body });
  return null;
}

/** Reply to, resolve or reopen a thread. Returns an error to show, or null. */
export function addToThread(view: EditorView, thread: string, kind: "comment" | "resolved" | "reopened", body?: string): string | null {
  return run(view, threadTransaction(view.state, thread, kind, body));
}

/** Delete a comment, or its whole thread when it is the first. Returns an error to show, or null. */
export function removeFromThread(view: EditorView, thread: string, index: number, seen: CommentEvent): string | null {
  return run(view, deleteTransaction(view.state, thread, index, seen));
}

const clickHighlight = EditorView.domEventHandlers({
  mousedown(event, view) {
    const target = event.target instanceof Element ? event.target.closest("[data-comment]") : null;
    const id = target?.getAttribute("data-comment") ?? null;
    if (view.state.field(commentUi).active !== id) view.dispatch({ effects: setActiveThread.of(id) });
    return false;
  },
});

/**
 * The editor's comments, for a surface that knows who is commenting.
 *
 * ⌘M (Ctrl-M elsewhere) starts a comment on the selection; ⌘L starts a Tex
 * comment on the selection or at the caret; ⌘⌥M is kept as the older chord.
 * The selection toolbar's buttons and the right-click menu do the same things.
 */
export function comments(host: CommentHost): Extension {
  return [
    commentHost.of(host),
    commentUi,
    commentsParsed,
    cellRange,
    menuRange,
    Prec.high(commentDecorations),
    clickHighlight,
    // The same words, keys and clicks inside a drawn table, whose cells keep their own (`cellSelection.ts`).
    cellComments({ comment: startCommentOn, tex: startTexCommentOn }),
    // High precedence: CodeMirror's default keymap binds Ctrl-M (off a Mac)
    // to "tab focus mode", which would swallow the comment shortcut.
    Prec.high(keymap.of([
      { key: "Mod-m", run: startComment },
      { key: "Mod-Alt-m", run: startComment },
      { key: "Mod-l", run: startTexComment, preventDefault: true },
    ])),
  ];
}
