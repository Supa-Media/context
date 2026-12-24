/**
 * Lists and tasks, read off the tree: hanging indents, finished tasks, and the
 * bullets and checkboxes that are drawn in place of their markers.
 *
 * Part of the Live Preview extension; `../livePreview.ts` is the facade that
 * re-exports the public names and holds the module map.
 */

import type { EditorState } from "@codemirror/state";
import { syntaxTree } from "@codemirror/language";
import { swallowTrailingSpace, type TextRange } from "./reveal";

/* ---------------------------- lists and tables ---------------------------- */

/** How far one level of a list steps in, in points: the marker sits in it. */
export const LIST_STEP = 24;
/** A drawn checkbox and the air after it: a 16pt box, then 12. */
export const TASK_STEP = 28;

/**
 * A line inside a list item, and where its text sits.
 *
 * ## Why a list needed anything at all
 *
 * `- item` was drawn as the literal hyphen it is, in the body font, with no
 * indent, so a nested list read as three hyphens in a column and a wrapped
 * item's second line started back at the margin, underneath its own bullet.
 *
 * ## Why an indent per *line* rather than per item
 *
 * A nested item's lines are also its parent's lines (the parent `ListItem`
 * spans the whole subtree), so the two would both want to indent them, by
 * different amounts. Deciding it here is one map keyed by line, written in
 * tree order, so the deepest item is simply the last writer.
 *
 * ## Why points and not `ch`
 *
 * It was a count of characters, and `ch` is the width of a zero: wider than a
 * hyphen, wider still than the spaces a nested item starts with, so a wrapped
 * line never landed under its own first letter and a nested list drifted with
 * the face. The markers are drawn at fixed widths now (`LIST_STEP`,
 * `TASK_STEP`, `orderedStep`), so every line of an item starts at one number
 * (UI guide 12, Quiet, 2026-12-22).
 */
export interface HangingIndent {
  /** The start of one line. */
  readonly from: number;
  /** Where the line's text starts, from the note's left edge. */
  readonly indent: number;
  /** How much of that the line's own marker takes: 0 on a line with no marker. */
  readonly marker: number;
  /** The spaces the line opens with, which the indent already stands for. */
  readonly lead: number;
}

/** The room a number takes: 24 for `1.`, wider by a digit's width for each more. */
export function orderedStep(mark: string): number {
  return LIST_STEP + Math.max(0, mark.length - 2) * 8;
}

/**
 * The hanging indent for every line that is inside a list item.
 *
 * Pure over the state, and exported for its own test.
 *
 * `frontEnd` is where the YAML frontmatter ends, and nothing before it is
 * touched, for the reason `hiddenMarkRanges` states at length: a `tags:` block
 * is a YAML sequence and the grammar reads it as a list. Defaults to zero so a
 * caller with no frontmatter says nothing.
 */
export function hangingIndents(state: EditorState, frontEnd = 0): HangingIndent[] {
  const byLine = new Map<number, HangingIndent>();
  const open: { to: number; indent: number }[] = [];
  syntaxTree(state).iterate({
    from: 0,
    to: state.doc.length,
    enter(node) {
      if (node.from < frontEnd) return;
      if (node.name !== "ListItem") return;
      const mark = node.node.getChild("ListMark");
      if (mark === null) return;
      while (open.length > 0 && open[open.length - 1]!.to < node.to) open.pop();
      const outer = open.length === 0 ? 0 : open[open.length - 1]!.indent;
      // `ListItem > Task > TaskMarker`, never a direct child: `getChild("TaskMarker")`
      // answers `null` here and reads exactly like a line that works.
      const task = node.node.getChild("Task")?.getChild("TaskMarker") ?? null;
      const bulleted = node.node.parent?.name === "BulletList";
      const own = bulleted ? (task === null ? LIST_STEP : 0) : orderedStep(state.doc.sliceString(mark.from, mark.to));
      const marker = own + (task === null ? 0 : TASK_STEP);
      const indent = outer + marker;
      open.push({ to: node.to, indent });
      const first = state.doc.lineAt(mark.from);
      for (let line = first; ; ) {
        // Written unconditionally: a deeper item is entered after its parent,
        // so the last write for a line is the innermost item that owns it.
        const lead = line.text.length - line.text.trimStart().length;
        byLine.set(line.from, { from: line.from, indent, marker: line === first ? marker : 0, lead });
        if (line.to >= node.to || line.to >= state.doc.length) break;
        line = state.doc.lineAt(line.to + 1);
      }
    },
  });
  return [...byLine.values()].sort((a, b) => a.from - b.from);
}

/**
 * An ordered item's `1. `, space and all, and the room it is drawn in, so the
 * item's words start where `hangingIndents` puts its wrapped lines. The number
 * is the author's own characters: this only gives it a fixed width.
 */
export function orderedMarks(state: EditorState, frontEnd = 0): (TextRange & { readonly width: number })[] {
  const out: (TextRange & { readonly width: number })[] = [];
  syntaxTree(state).iterate({
    from: 0,
    to: state.doc.length,
    enter(node) {
      if (node.from < frontEnd || node.name !== "ListMark") return;
      if (node.node.parent?.parent?.name !== "OrderedList") return;
      const width = orderedStep(state.doc.sliceString(node.from, node.to));
      out.push({ from: node.from, to: swallowTrailingSpace(state.doc, node.to), width });
    },
  });
  return out;
}

/**
 * A piece of list syntax drawn as the thing it means.
 *
 * A union rather than one shape with optional fields, because the two are not
 * variations of each other: a bullet is a **character** standing in for a
 * character, and a checkbox is a **control** standing in for three. The first
 * version gave both a `glyph: string` and drew ☐ for a task, which is how a
 * checkbox came to be a piece of text in a text font — thin, differently shaped
 * on every platform, and not obviously pressable. See `TaskWidget`.
 */
export type ListGlyph =
  | { readonly kind: "bullet"; readonly from: number; readonly to: number }
  /** A bullet task's `- `, hidden so the checkbox is the only marker drawn. */
  | { readonly kind: "gone"; readonly from: number; readonly to: number }
  | {
      readonly kind: "task";
      readonly from: number;
      readonly to: number;
      /** `[x]` rather than `[ ]`. Decides both the box and its line's text. */
      readonly checked: boolean;
    };

/**
 * Is this `TaskMarker` ticked?
 *
 * "Anything that is not `[ ]`" rather than "is `[x]`", which reads as though it
 * were generous and is not: lezer's GFM grammar recognises only `[ ]`, `[x]`
 * and `[X]` as a `TaskMarker`, so a plugin's `[-]` for a cancelled task is
 * never a `Task` node and never reaches here. The phrasing is for the `[X]`
 * that a capital-writing editor produces, and the limit is pinned by a test —
 * a comment claiming the generous reading was written first and was wrong.
 */
export function isTicked(
  doc: { sliceString: (from: number, to: number) => string },
  from: number,
  to: number,
): boolean {
  return doc.sliceString(from, to).toLowerCase() !== "[ ]";
}

/**
 * The text of every finished task, so it can be drawn as finished.
 *
 * The other half of a checkbox, and the half a glyph could never have: in
 * Obsidian a completed task's text is struck through and dimmed, which is what
 * lets somebody skim a list and see what is left without reading it. The box
 * alone says the same thing in a space one character wide.
 *
 * **Unconditional, unlike the box.** The markup a task is written in hides when
 * the caret leaves its line and comes back when it enters — that is the reveal
 * rule, and it applies to `[x]` because those are three characters somebody may
 * want to edit. Whether the task is *done* is not markup; it is what the note
 * says. So the strikethrough stays put while the caret moves through the line,
 * exactly as a heading stays large while you edit it. "Styling is unconditional
 * — that is the 'live' in Live Preview."
 *
 * The range starts after the marker and its one following space: a strikethrough
 * over leading whitespace draws a line into the gap before the first word.
 */
export function completedTasks(state: EditorState, frontEnd = 0): TextRange[] {
  const done: TextRange[] = [];
  syntaxTree(state).iterate({
    from: 0,
    to: state.doc.length,
    enter(node) {
      if (node.from < frontEnd) return;
      if (node.name !== "Task") return;
      const marker = node.node.getChild("TaskMarker");
      if (marker === null || !isTicked(state.doc, marker.from, marker.to)) return;
      const from = swallowTrailingSpace(state.doc, marker.to);
      if (from >= node.to) return;
      done.push({ from, to: node.to });
    },
  });
  return done;
}

/**
 * Bullets and checkboxes, drawn as a bullet and a checkbox.
 *
 * ## The one construct in this file that does NOT reveal under the caret
 *
 * Everything else here hides its markup when the cursor is elsewhere and shows
 * it the instant the cursor arrives, because you cannot edit syntax you cannot
 * see. **A list marker is the exception, and on a touch screen the reveal rule
 * was not a nicety being traded away — it made the checkbox unpressable.**
 *
 * A tap on a phone places the caret before the synthesized `mousedown` arrives.
 * So the sequence was: finger lands, caret goes on that line, the line is now
 * "revealed", the decoration is recomputed, the widget is replaced by the
 * literal `- [x] ` — and then `mousedown` fires and finds nothing under it,
 * because the element the press was aimed at no longer exists. The owner
 * described it exactly: "it's impossible to click, it just goes back into text
 * form", on mobile, with desktop fine. Desktop was fine for an unrelated
 * reason: there the handler's own `preventDefault()` stops the caret landing,
 * so the box survived its own press.
 *
 * Obsidian does not reveal these either, and the owner's description of it is
 * the specification: "you are able to check the box in UI form, but still edit
 * it as text if you hit the back button". Which is what a replaced range gives
 * you for free — arrowing or backspacing into it edits the characters
 * underneath. Nothing is hidden from editing; it is drawn as what it means and
 * it stays drawn.
 *
 * The rest of the file is unchanged: `**bold**`, `## heading` and a link's
 * plumbing still come back the moment the caret enters them. The difference is
 * what the markup *is*. `**` is punctuation around text you are formatting, and
 * hiding it permanently would be a block editor with extra steps. `- ` and
 * `[x]` are a marker and a control — there is no formatted text inside them to
 * edit, and drawing them is the entire feature.
 *
 * An ordered list's `1.` is deliberately left alone. It is already the number a
 * reader wants to see, and replacing it with a drawn one would mean this editor
 * renumbering a list, which is a document model doing the counting — the exact
 * thing this file exists not to have.
 *
 * `frontEnd` excludes the frontmatter — see `hangingIndents`. A YAML sequence
 * drawn with bullets would be the editor decorating text it has already decided
 * to draw as plain metadata.
 */
export function listGlyphs(state: EditorState, frontEnd = 0): ListGlyph[] {
  const glyphs: ListGlyph[] = [];
  syntaxTree(state).iterate({
    from: 0,
    to: state.doc.length,
    enter(node) {
      if (node.from < frontEnd) return;
      if (node.name === "ListMark") {
        const parent = node.node.parent;
        // `1.` is a number, not a marker to redraw. See above.
        if (parent === null || parent.parent?.name !== "BulletList") return;
        // A task draws its checkbox alone: the `- ` before `[ ]` is taken off the screen.
        const task = parent.getChild("Task")?.getChild("TaskMarker") ?? null;
        if (task !== null) {
          glyphs.push({ kind: "gone", from: node.from, to: task.from });
          return;
        }
        // The glyph takes the space after the marker too, so the drawn bullet is exactly `LIST_STEP`.
        glyphs.push({
          kind: "bullet",
          from: node.from,
          to: swallowTrailingSpace(state.doc, node.to),
        });
        return;
      }
      if (node.name !== "TaskMarker") return;
      glyphs.push({
        kind: "task",
        from: node.from,
        // Takes the space after `[ ]` as well, so the drawn box is `TASK_STEP` with its space.
        to: swallowTrailingSpace(state.doc, node.to),
        checked: isTicked(state.doc, node.from, node.to),
      });
    },
  });
  return glyphs;
}
