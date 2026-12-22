/**
 * The air between a note's blocks.
 *
 * A paragraph break in the file is a blank line, and the editor drew it as one:
 * a whole empty line of type, the same 24 whether it stood between two
 * paragraphs or under a heading. So nothing on the page was grouped with
 * anything, and a heading floated as far from its own text as from the text
 * before it.
 *
 * The blank line is still there, still in the file and still a place to put
 * the caret; it is only drawn at the height the gap should have. What decides
 * the height is the two blocks either side of it, and the larger of their two
 * wishes wins, as CSS margins collapse (UI guide 12, "Spacing between blocks").
 *
 * **By structure, never by the caret.** A gap that opened up while the caret
 * was in it would move the page under every arrow key. And only the first
 * blank line of a run is drawn short, and only when a line follows it, so
 * pressing Enter always visibly adds a line.
 *
 * A block written straight under another with no blank line between them gets
 * the same air as padding on its own first line.
 *
 * Part of the Live Preview extension; `../livePreview.ts` is the facade that
 * re-exports the public names and holds the module map.
 */

import type { EditorState, Line } from "@codemirror/state";
import { syntaxTree } from "@codemirror/language";

/** The heights a gap may have. The stylesheet has a class for each. */
export const GAPS = [8, 16, 24, 32] as const;
export type Gap = (typeof GAPS)[number];

export interface RhythmLine {
  /** The start of the line. */
  readonly from: number;
  /** `gap`: a blank line, drawn this tall. `space`: a written one, with this much air above it. */
  readonly kind: "gap" | "space";
  readonly size: Gap;
}

interface Block {
  readonly from: number;
  readonly to: number;
  readonly name: string;
}

const PARAGRAPH: Gap = 16;
const ITEM: Gap = 8;

function above(name: string): Gap {
  if (name === "ATXHeading1" || name === "ATXHeading2") return 32;
  // A rule's own line is 16 high with the hairline through its middle, so 24 reads as 32.
  if (/^ATXHeading/.test(name) || name === "Blockquote" || name === "HorizontalRule") return 24;
  // A table brings the rest of its own air: the handles above it and its controls below (`styles/plainTable.ts`).
  if (name === "Table") return ITEM;
  return PARAGRAPH;
}

function below(name: string): Gap {
  if (name === "ATXHeading1" || name === "ATXHeading2") return PARAGRAPH;
  if (/^ATXHeading/.test(name)) return ITEM;
  if (name === "Blockquote" || name === "HorizontalRule") return 24;
  if (name === "Table") return ITEM;
  return PARAGRAPH;
}

const isHeading = (name: string) => /^ATXHeading/.test(name);
const isList = (name: string) => name === "BulletList" || name === "OrderedList";

function gapBetween(before: Block | null, after: Block): Gap {
  if (before === null) return PARAGRAPH;
  if (after.name === "Table" || before.name === "Table") {
    const other = before.name === "Table" ? above(after.name) : below(before.name);
    return (other === PARAGRAPH ? ITEM : other) as Gap;
  }
  const wish = Math.max(below(before.name), above(after.name));
  // A heading belongs to what is under it, so its own smaller gap wins over a paragraph's.
  if (isHeading(before.name) && !isHeading(after.name) && above(after.name) === PARAGRAPH) return below(before.name);
  return wish as Gap;
}

/**
 * `from` is where the note's text starts: after the frontmatter. `titleTo` is
 * the end of the note's title line, or null without one. The property row
 * hangs under the title and brings its own air, so the blank line after it is
 * a plain paragraph gap whatever follows.
 */
export function rhythmLines(state: EditorState, from = 0, titleTo: number | null = null): RhythmLine[] {
  const doc = state.doc;
  const blocks: Block[] = [];
  const items: number[] = [];
  const fences: Block[] = [];
  syntaxTree(state).iterate({
    from,
    to: doc.length,
    enter(node) {
      if (node.name === "Document") return true;
      if (node.from < from) return false;
      if (node.name === "FencedCode") fences.push({ from: node.from, to: node.to, name: node.name });
      if (node.name === "ListItem") items.push(doc.lineAt(node.from).from);
      if (node.node.parent?.name === "Document") blocks.push({ from: node.from, to: node.to, name: node.name });
      return isList(node.name) || node.name === "ListItem";
    },
  });

  const out: RhythmLine[] = [];
  const blank = (line: Line) => line.text.trim() === "";
  const between = (first: number, last: number, size: Gap) => {
    // Lines `first..last` are every line strictly between two blocks.
    if (first <= last && blank(doc.line(first))) out.push({ from: doc.line(first).from, kind: "gap", size });
  };

  let previous: Block | null = null;
  for (const block of blocks) {
    const start = doc.lineAt(block.from).number;
    if (previous !== null) {
      const end = doc.lineAt(previous.to).number;
      const underTitle = titleTo !== null && previous.from <= titleTo && previous.to >= titleTo;
      const size = underTitle ? PARAGRAPH : gapBetween(previous, block);
      if (start > end + 1) between(end + 1, start - 1, size);
      else if (start === end + 1 && !underTitle && block.name !== "Blockquote") {
        out.push({ from: doc.line(start).from, kind: "space", size });
      }
    }
    previous = block;
  }

  /*
    Inside a list, an item sits 8 under the one before it, whether the author
    left a blank line between them or not. The first item of a list that opens
    a block has had its air from the block's own gap.
  */
  const opens = new Set(blocks.filter((block) => isList(block.name)).map((block) => doc.lineAt(block.from).from));
  for (const at of items) {
    if (opens.has(at)) continue;
    const line = doc.lineAt(at);
    const above = line.number > 1 ? doc.line(line.number - 1) : null;
    if (above === null || !blank(above)) out.push({ from: at, kind: "space", size: ITEM });
  }
  for (const block of blocks) {
    if (!isList(block.name)) continue;
    const last = doc.lineAt(block.to).number;
    for (let number = doc.lineAt(block.from).number + 1; number < last; number += 1) {
      const line = doc.line(number);
      if (!blank(line) || blank(doc.line(number - 1))) continue;
      if (fences.some((fence) => line.from >= fence.from && line.from <= fence.to)) continue;
      out.push({ from: line.from, kind: "gap", size: ITEM });
    }
  }
  return out.sort((a, b) => a.from - b.from);
}
