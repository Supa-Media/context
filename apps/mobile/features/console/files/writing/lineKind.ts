/**
 * What a line is, chosen from the writing bar or the right-click menu: a
 * bullet, a number, a checkbox, a quote, a heading.
 *
 * Choosing replaces what the line was, and choosing the same again takes it
 * off. Putting the new marker in front of the old one is what these keys used
 * to do: a bullet made a checklist read `- [ ] - milk`, and a checklist made a
 * bullet read `[ ] milk`.
 */

import { ChangeSet, type EditorState, type Line } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { countsUp, itemLine, remark, renumber } from "./listLines";
import { lineChanges, lineReader, listText } from "./listText";

const HEADING = /^#{1,6}[ \t]+/;
const QUOTE = /^(?: {0,3}>[ \t]?)+/;

/** The lines the selection covers. One that ends at the start of a line does not take that line. */
function chosenLines(state: EditorState): Line[] {
  const { from, to, empty } = state.selection.main;
  const lines: Line[] = [];
  for (let { number } = state.doc.lineAt(from); number <= state.doc.lines; number += 1) {
    const line = state.doc.line(number);
    if (line.from > to || (!empty && line.from === to && lines.length > 0)) break;
    lines.push(line);
  }
  // Blank lines between chosen paragraphs stay blank.
  return lines.length === 1 ? lines : lines.filter((line) => line.text.trim() !== "");
}

function write(view: EditorView, first: number, was: readonly string[], now: readonly string[]): void {
  const changes = ChangeSet.of(lineChanges(view.state, first, was, now), view.state.doc.length);
  if (changes.empty) return;
  // The caret goes after a marker put in where it stood, ready for the words.
  view.dispatch({ changes, selection: view.state.selection.map(changes, 1), scrollIntoView: true, userEvent: "input" });
}

/** The line with its heading or list marker gone, any quote it is in kept. */
function plain(text: string): { quote: string; words: string } {
  const item = itemLine(text);
  if (item !== null) return { quote: item.quote, words: text.slice(item.wordsFrom) };
  const quote = QUOTE.exec(text)?.[0] ?? "";
  return { quote, words: text.slice(quote.length).trimStart().replace(HEADING, "") };
}

/** `- `, `1. ` or `- [ ] `: every chosen line that kind of item, or ordinary again if they all were. */
function setList(view: EditorView, prefix: string): void {
  const task = prefix.includes("[");
  const numbered = /\d/.test(prefix);
  const chosen = chosenLines(view.state);
  if (chosen.length === 0) return;
  const isKind = (text: string): boolean => {
    const item = itemLine(text);
    return item !== null && item.task === task && item.marker.length > 1 === numbered;
  };
  const off = chosen.every((line) => isKind(line.text));

  // Every line from the first chosen one's list to the last one's, so numbers and children follow.
  const read = lineReader(view.state);
  const start = Math.min(chosen[0]!.number, listText(view.state, chosen[0]!.number, read).first);
  const tail = listText(view.state, chosen.at(-1)!.number, read);
  const end = Math.max(chosen.at(-1)!.number, tail.first + tail.lines.length - 1);
  const was: string[] = [];
  for (let number = start; number <= end; number += 1) was.push(read(number));

  const now = [...was];
  const fresh = new Set<number>();
  for (const { number } of chosen) {
    const index = number - start;
    const text = now[index]!;
    const item = itemLine(text);
    const { quote, words } = plain(text);
    if (off) {
      now[index] = quote + words;
    } else if (item === null) {
      now[index] = quote + prefix + words;
    } else if (!isKind(text)) {
      now[index] = text.slice(0, item.markerFrom + item.marker.length) + (task ? " [ ] " : " ") + words;
      const marker = numbered ? "1." : item.marker.length > 1 ? "-" : item.marker;
      if (marker !== item.marker) remark(now, index, marker);
    }
    fresh.add(index);
  }
  write(view, start, was, numbered ? renumber(now, fresh, { only: countsUp(was) ? undefined : fresh }) : now);
}

/** `> ` on every chosen line, or off them all. */
function setQuote(view: EditorView): void {
  const chosen = chosenLines(view.state);
  if (chosen.length === 0) return;
  const first = chosen[0]!.number;
  const last = chosen.at(-1)!.number;
  const was: string[] = [];
  for (let number = first; number <= last; number += 1) was.push(view.state.doc.line(number).text);
  const quoted = (text: string): boolean => /^ {0,3}>/.test(text);
  const off = was.every((text) => quoted(text) || text.trim() === "") && was.some(quoted);
  const quote = (text: string): string => (text.trim() === "" && was.length > 1 ? ">" : `> ${text}`);
  write(view, first, was, was.map((text) => (off ? text.replace(/^ {0,3}>[ \t]?/, "") : quote(text))));
}

/**
 * `# ` to `###### `, or nothing for body text. The caret's line only: a
 * heading over every line of a selection is never what somebody meant.
 */
export function setHeading(view: EditorView, prefix: string, toggle: boolean): void {
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  const quote = QUOTE.exec(line.text)?.[0] ?? "";
  const rest = line.text.slice(quote.length);
  const had = HEADING.exec(rest)?.[0] ?? "";
  if (prefix === "" || (toggle && had === prefix)) {
    write(view, line.number, [line.text], [quote + rest.slice(had.length)]);
    return;
  }
  write(view, line.number, [line.text], [quote + prefix + plain(line.text).words]);
}

/** The bar's and the menu's line keys, by the marker each writes. */
export function toggleLineKind(view: EditorView, prefix: string): void {
  if (prefix.startsWith("#")) setHeading(view, prefix, true);
  else if (prefix.startsWith(">")) setQuote(view);
  else setList(view, prefix);
}
