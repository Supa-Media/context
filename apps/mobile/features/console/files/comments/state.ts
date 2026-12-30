/**
 * What the comments extension keeps: who is commenting, the note's parsed threads, which one is open, what is being
 * written, and the words selected in a table's cell. Apart from `extension.ts` (which re-exports it) so that a drawn
 * table can read the threads in its cells without importing the commands that write them.
 */

import { Facet, StateEffect, StateField, type ChangeSet, type EditorState } from "@codemirror/state";
import {
  parseComments,
  type CommentAnchor,
  type CommentsBlock,
  type CommentThread,
} from "@context/shared/src/comments.cjs";

/** What the surface around the editor tells it: who is commenting. */
export interface CommentHost {
  /** The `@handle` new comments are signed with, or null when nobody can comment here. */
  author: () => string | null;
  /**
   * Where a visitor goes to be able to reply, or absent where signing in is
   * not the answer (a member who may read but not write). A thread says
   * "Sign in to reply" only when this is there.
   */
  signIn?: () => (() => void) | undefined;
  /**
   * Whether the viewer may delete anyone's comments (a workspace owner), not
   * just their own. Absent means own comments only.
   */
  moderator?: () => boolean;
}

export const commentHost = Facet.define<CommentHost, CommentHost>({
  combine: (values) => values[0] ?? { author: () => null },
});

/**
 * A comment being written, before it exists in the file. A point (`from ===
 * to`) is only ever the caret of a Tex comment, whose `prefill` is "@Tex ".
 */
export interface Draft {
  from: number;
  to: number;
  prefill?: string;
  /** Words in a drawn table's cell, where the note's own caret is not and must not be put (`cellSelection.ts`). */
  cell?: boolean;
}

export interface CommentUi {
  active: string | null;
  draft: Draft | null;
  showResolved: boolean;
}

/** What a Tex comment starts with: the mention, and the space before the words. */
export const TEX_PREFILL = "@Tex ";

export const setActiveThread = StateEffect.define<string | null>();
export const setDraft = StateEffect.define<Draft | null>();
export const setShowResolved = StateEffect.define<boolean>();

/** Where a draft is after an edit: a point stays a point; words that were all deleted take the draft with them. */
function mapDraft(draft: Draft, changes: ChangeSet): Draft | null {
  if (draft.from === draft.to) {
    const at = changes.mapPos(draft.from, 1);
    return { ...draft, from: at, to: at };
  }
  const from = changes.mapPos(draft.from, 1);
  const to = changes.mapPos(draft.to, -1);
  return from < to ? { ...draft, from, to } : null;
}

export const commentUi = StateField.define<CommentUi>({
  create: () => ({ active: null, draft: null, showResolved: false }),
  update(value, tr) {
    let next = value;
    if (tr.docChanged && next.draft !== null) {
      next = { ...next, draft: mapDraft(next.draft, tr.changes) };
    }
    for (const effect of tr.effects) {
      if (effect.is(setActiveThread)) next = { ...next, active: effect.value };
      if (effect.is(setDraft)) next = { ...next, draft: effect.value, active: effect.value === null ? next.active : null };
      if (effect.is(setShowResolved)) next = { ...next, showResolved: effect.value };
    }
    return next;
  },
});

export interface ParsedComments {
  threads: CommentThread[];
  anchors: Map<string, CommentAnchor>;
  block: CommentsBlock | null;
  /**
   * The `[from, to)` of both markers of every anchor. Only paired markers
   * outside code are hidden: half an anchor left behind by an edit stays
   * visible, which is the honest way to show that something is broken.
   */
  markers: { from: number; to: number }[];
}

function parse(state: EditorState): ParsedComments {
  const { threads, anchors, block } = parseComments(state.doc.toString());
  const markers: { from: number; to: number }[] = [];
  for (const anchor of anchors.values()) {
    markers.push({ from: anchor.openStart, to: anchor.from }, { from: anchor.to, to: anchor.closeEnd });
  }
  return { threads, anchors, block, markers };
}

export const commentsParsed = StateField.define<ParsedComments>({
  create: parse,
  update: (value, tr) => (tr.docChanged ? parse(tr.state) : value),
});

/** One stretch of the note drawn as commented on. `id` is its thread, or null for a comment being written. */
export interface CommentHighlight {
  id: string | null;
  from: number;
  /** Equal to `from` for a point (⌘L at a bare caret), which is drawn as a ✦. */
  to: number;
  className: string;
}

/** What is highlighted now: every open thread's words (resolved ones when asked for), then the draft's. */
export function commentHighlights(state: EditorState): CommentHighlight[] {
  const parsed = state.field(commentsParsed, false);
  const ui = state.field(commentUi, false);
  if (parsed === undefined || ui === undefined) return [];
  const byId = new Map(parsed.threads.map((thread) => [thread.id, thread]));
  const found: CommentHighlight[] = [];
  for (const [id, anchor] of parsed.anchors) {
    const thread = byId.get(id);
    if (!thread || anchor.from > anchor.to) continue;
    if (thread.status === "resolved" && !ui.showResolved) continue;
    const classes = ["cm-cmt-hl"];
    if (ui.active === id) classes.push("cm-cmt-hl-active");
    if (thread.status === "resolved") classes.push("cm-cmt-hl-resolved");
    found.push({ id, from: anchor.from, to: anchor.to, className: classes.join(" ") });
  }
  if (ui.draft !== null) found.push({ id: null, from: ui.draft.from, to: ui.draft.to, className: "cm-cmt-hl cm-cmt-hl-active" });
  return found;
}

export const setCellRange = StateEffect.define<{ from: number; to: number } | null>();

/** A range that is set by its effect, follows the note's edits, and is gone when its words are. */
function heldRange(set: typeof setCellRange) {
  return StateField.define<{ from: number; to: number } | null>({
    create: () => null,
    update(value, tr) {
      for (const effect of tr.effects) if (effect.is(set)) return effect.value;
      if (value === null || !tr.docChanged) return value;
      const from = tr.changes.mapPos(value.from, 1);
      const to = tr.changes.mapPos(value.to, -1);
      return from < to ? { from, to } : null;
    },
  });
}

/**
 * The words selected inside a table's cell, as a range of the note, or null. A cell is a text box of its own, so the
 * editor's selection never holds them; `cellSelection.ts` reads them off the page and keeps them here, and everything
 * that asks what there is to comment on (`commentableSelection`) answers with them.
 */
export const cellRange = heldRange(setCellRange);

/** The words a cell's right-click menu was opened on: the menu takes the focus, and the cell its selection with it. */
export const setMenuRange = StateEffect.define<{ from: number; to: number } | null>();
export const menuRange = heldRange(setMenuRange);
