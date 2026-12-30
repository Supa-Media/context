/**
 * Enter and Shift-Enter by hand: the next item, out of a list or a quote, and
 * a line split inside bold words or a link with both halves still what they
 * were. `writingKeys.ts` binds them, beside the other keys of a line.
 */

import { ChangeSet, EditorState, Transaction, type Line, type TransactionSpec } from "@codemirror/state";
import { insertNewlineAndIndent } from "@codemirror/commands";
import { insertNewlineContinueMarkupCommand } from "@codemirror/lang-markdown";
import { type Command, type EditorView } from "@codemirror/view";
import { inLiteral } from "../emoji/emojiInline";
import { frontmatterRange } from "../livePreview/frontmatter";
import { hiddenMarksIn, symbolsHidden } from "../livePreview/symbols";
import { linksAt, pastStyles, stylesAt } from "./caretPlace";
import { withoutSelection } from "./keepStyles";
import { blockAt, headingWords, inCode, itemAt, quoteWords, wordsStart } from "./lineOpening";
import { countsUp, renumber, repeatsNumber, type ItemLine } from "./listLines";
import { lineChanges, listText } from "./listText";

/** The caret and its line, or `null` when words are selected or there are several carets. */
export function caretLine(state: EditorState): { at: number; line: Line; offset: number } | null {
  const { ranges, main } = state.selection;
  if (ranges.length !== 1 || !main.empty) return null;
  const line = state.doc.lineAt(main.head);
  return { at: main.head, line, offset: main.head - line.from };
}

/*
  `input` rather than `delete` for every edit here: `symbols.ts` reads a
  `delete` beside the caret as one letter being removed and moves it onto the
  nearest letter on screen, which is right for a letter and not for a bullet.
*/
export function edit(view: EditorView, spec: TransactionSpec): true {
  view.dispatch({ ...spec, scrollIntoView: true, userEvent: "input" });
  return true;
}

/** The next item's opening, for a line that goes on from `item`. A list that repeats one number goes on doing so. */
function nextOpening(item: ItemLine, repeats: boolean): string {
  const counts = item.marker.length > 1 && !repeats;
  const marker = counts ? `${Number(item.marker.slice(0, -1)) + 1}${item.marker.slice(-1)}` : item.marker;
  return `${item.quote}${item.space}${marker} ${item.task ? "[ ] " : ""}`;
}

/** The item whose words this line carries on, and its line's number, or `null`: not code, nor a paragraph of its own. */
function itemAbove(state: EditorState, line: Line): { item: ItemLine; number: number } | null {
  if (line.text.trim() === "" || !/^[ \t]/.test(line.text)) return null;
  const words = blockAt(state, line.to, ["Paragraph", "Task", "FencedCode", "CodeBlock", "HTMLBlock", "Table", "ListItem"]);
  if (words === null || (words.name !== "Paragraph" && words.name !== "Task") || words.parent?.name !== "ListItem") return null;
  const opens = state.doc.lineAt(words.parent.from);
  if (opens.number === line.number || state.doc.lineAt(words.from).number !== opens.number) return null;
  const item = itemAt(state, opens);
  return item === null || item.quote !== "" ? null : { item, number: opens.number };
}

/** Never makes a tight list loose: a second Enter ends it, however short it is. */
const continueMarkup = insertNewlineContinueMarkupCommand({ nonTightLists: false });

/** The list with the line at `index` made two, its numbers put right if it counted before. */
function opened(lines: readonly string[], index: number, upper: string, lower: string): string[] {
  const now = [...lines.slice(0, index), upper, lower, ...lines.slice(index + 1)];
  return countsUp(lines) ? renumber(now) : now;
}

/**
 * Before a line is split: a caret at the end of bold words goes after their
 * marks, one before their first letter goes in front of them, and one inside
 * them closes the marks on this line and opens them on
 * the next, a web link's too. Emphasis cannot cross a paragraph, so `**one` over `two**` was two
 * lines of stars.
 */
function closedStyles(state: EditorState): TransactionSpec | null {
  const caret = caretLine(state);
  if (caret === null || state.readOnly || inCode(state, caret.line)) return null;
  const { line } = caret;
  // What was deleted can leave two marks read as one, with the caret in it.
  const mark = [...hiddenMarksIn(state, line.from, line.to)].find((each) => each.from < caret.at && each.to > caret.at);
  let at = pastStyles(state, mark?.to ?? caret.at);
  const wiki = [...line.text.matchAll(/\[\[[^[\]]*\]\]/g)].find((each) => line.from + each.index < at && line.from + each.index + each[0].length > at);
  if (wiki !== undefined && !inLiteral(state, at)) at = line.from + wiki.index + wiki[0].length;
  const around = [...stylesAt(state, at), ...linksAt(state, at)].sort((a, b) => b.from - a.from);
  // Before the first letter of one, or after the last, the line splits outside it.
  for (const each of around) {
    if (state.sliceDoc(each.from, at).trim() === "") at = Math.min(at, each.node.from);
    else if (state.sliceDoc(at, each.to).trim() === "") at = Math.max(at, each.node.to);
  }
  const split = around.filter((each) => each.from < at && each.to > at).reverse();
  if (split.length === 0) return at === caret.at ? null : { selection: { anchor: at } };
  const closes = split.map((each) => state.sliceDoc(each.to, each.node.to)).reverse().join("");
  const opens = split.map((each) => state.sliceDoc(each.node.from, each.from)).join("");
  // A space at the split goes: a mark beside one is not a mark.
  const before = state.sliceDoc(line.from, at);
  const after = state.sliceDoc(at, line.to);
  if (line.number > 1 && before.trim() === state.sliceDoc(line.from, line.from + wordsStart(state, line)).trim()) {
    // The first letter of a line the style ran on to: it closes at the end of the line above.
    const above = state.doc.line(line.number - 1);
    return {
      changes: [{ from: above.from + above.text.trimEnd().length, insert: closes }, { from: at, insert: opens }],
      selection: { anchor: at + closes.length },
    };
  }
  const from = at - (before.length - before.trimEnd().length);
  const to = at + (after.length - after.trimStart().length);
  return { changes: { from, to, insert: closes + opens }, selection: { anchor: from + closes.length } };
}

/**
 * Enter, with whatever is selected gone first and the marks at the caret
 * settled, so it splits plain places in the text. All of it is one step to undo.
 */
export const enterAnywhere: Command = (view) => {
  let { state } = view;
  let changes = ChangeSet.empty(state.doc.length);
  const settle = (spec: TransactionSpec | null): boolean => {
    if (spec === null) return false;
    const next = state.update({ ...spec, filter: false });
    changes = changes.compose(next.changes);
    state = next.state;
    return true;
  };
  if (state.readOnly) return enter(view);
  const taken = settle(symbolsHidden(state) ? withoutSelection(state) : null);
  if (!settle(closedStyles(state)) && !taken) return enter(view);
  const settled = {
    state,
    dispatch(next: Transaction | TransactionSpec) {
      const split = next instanceof Transaction ? next : state.update(next);
      edit(view, { changes: changes.compose(split.changes), selection: split.newSelection });
    },
  } as EditorView;
  return enter(settled) || insertNewlineAndIndent(settled);
};

const enter: Command = (view) => {
  const { state } = view;
  if (state.readOnly) return false;
  const caret = caretLine(state);
  if (caret === null) return continueMarkup(view);
  const { at, line, offset } = caret;
  const { lineBreak } = state;

  // At the start of a heading's words, the heading goes down a line whole.
  const heading = headingWords(state, line);
  if (heading !== null && offset <= heading && line.text.slice(heading).trim() !== "") {
    if (!hasTextAbove(state, line)) return false;
    return edit(view, { changes: { from: line.from, insert: lineBreak }, selection: { anchor: at + lineBreak.length } });
  }

  const item = itemAt(state, line);
  if (item !== null) {
    // At the start of an item's words, an empty item opens above it.
    if (offset === item.wordsFrom && line.text.slice(offset).trim() !== "") {
      const opening = line.text.slice(0, item.wordsFrom).replace(/\[[xX]\]/, "[ ]");
      const { first, lines } = listText(state, line.number);
      const index = line.number - first;
      const now = opened(lines, index, opening, nextOpening(item, repeatsNumber(lines, index)) + line.text.slice(offset));
      const own = now[index + 1]!;
      const words = own.length - (line.text.length - offset);
      const kept = item.task ? own.slice(0, words).replace("[ ] ", line.text.slice(item.wordsFrom - 4, item.wordsFrom)) : own.slice(0, words);
      return edit(view, {
        changes: [
          { from: line.from, to: at, insert: now[index]! + lineBreak + kept },
          ...lineChanges(state, line.number + 1, lines.slice(index + 1), now.slice(index + 2)),
        ],
        selection: { anchor: line.from + now[index]!.length + lineBreak.length + kept.length },
      });
    }
    return continueMarkup(view);
  }

  // An empty quoted line ends the quote, one level at a time.
  const quote = quoteWords(state, line);
  if (quote !== null && line.text.slice(quote).trim() === "") {
    if (!inCode(state, line)) return leaveQuote(view, line, quote);
    // A blank line of quoted code is only a blank line.
    const insert = lineBreak + line.text.slice(0, quote);
    return edit(view, { changes: { from: at, insert }, selection: { anchor: at + insert.length } });
  }

  if (closeFence(view, line, at)) return true;

  // From an item's second line (Shift-Enter), the next item.
  const above = offset === 0 ? null : itemAbove(state, line);
  if (above !== null) {
    const { first, lines } = listText(state, line.number);
    const index = line.number - first;
    const opening = nextOpening(above.item, repeatsNumber(lines, above.number - first));
    const now = opened(lines, index, line.text.slice(0, offset).trimEnd(), opening + line.text.slice(offset).trimStart());
    return edit(view, {
      changes: [
        { from: line.from, to: line.to, insert: now[index]! + lineBreak + now[index + 1]! },
        ...lineChanges(state, line.number + 1, lines.slice(index + 1), now.slice(index + 2)),
      ],
      selection: { anchor: line.from + now[index]!.length + lineBreak.length + opening.length },
    });
  }
  return continueMarkup(view);
};

/** A title's own line keeps the ordinary Enter: nothing goes above it (`titleLock.ts`). */
function hasTextAbove(state: EditorState, line: Line): boolean {
  const above = state.doc.sliceString(0, line.from);
  return above.slice(frontmatterRange(above)?.to ?? 0).trim() !== "";
}

/** The quote markers left when the innermost one goes. */
export function outerQuote(markers: string): string {
  const outer = markers.replace(/>[ \t]?$/, "");
  return outer.includes(">") ? outer : "";
}

/**
 * Take the innermost `>` off an empty quoted line. A blank line is left between
 * the quote and what follows: words straight under a quote are still quoted.
 */
export function leaveQuote(view: EditorView, line: Line, words: number): true {
  const outer = outerQuote(line.text.slice(0, words));
  const above = line.number > 1 ? view.state.doc.line(line.number - 1).text : "";
  const gap = above.trim() === "" ? "" : `${outer.trimEnd()}${view.state.lineBreak}`;
  return edit(view, {
    changes: { from: line.from, to: line.to, insert: gap + outer },
    selection: { anchor: line.from + gap.length + outer.length },
  });
}

/**
 * Enter after a closing fence that the block's own indent pushed over: the
 * fence goes back to the margin its opening is at. Four spaces in, it would not
 * close anything, and the rest of the note would be code.
 */
function closeFence(view: EditorView, line: Line, at: number): boolean {
  const { state } = view;
  const match = /^([ \t]+)(`{3,}|~{3,})[ \t]*$/.exec(line.text);
  if (match === null || at !== line.to) return false;
  const node = blockAt(state, line.from + match[1]!.length, ["FencedCode"]);
  if (node === null) return false;
  const opening = state.doc.lineAt(node.from);
  const open = /^([ \t]*)(`{3,}|~{3,})/.exec(opening.text);
  if (opening.number === line.number || open === null) return false;
  if (open[2]![0] !== match[2]![0] || match[2]!.length < open[2]!.length) return false;
  const insert = open[1]! + match[2]! + state.lineBreak + open[1]!;
  return edit(view, { changes: { from: line.from, to: line.to, insert }, selection: { anchor: line.from + insert.length } });
}

/** Shift-Enter: another line of the same item or quote, under its words. */
export const softBreak: Command = (view) => {
  const { state } = view;
  const caret = caretLine(state);
  if (caret === null || state.readOnly) return false;
  const { at, line, offset } = caret;
  const item = itemAt(state, line);
  let opening: string;
  if (item !== null && offset >= item.wordsFrom) {
    opening = `${item.quote}${item.space}${" ".repeat(item.marker.length + 1)}`;
  } else {
    const quote = quoteWords(state, line);
    if (quote !== null && offset >= quote) opening = line.text.slice(0, quote);
    else if (itemAbove(state, line) !== null) opening = /^[ \t]*/.exec(line.text)![0];
    else return false;
  }
  const insert = state.lineBreak + opening;
  return edit(view, { changes: { from: at, insert }, selection: { anchor: at + insert.length } });
};
