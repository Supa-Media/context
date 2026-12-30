/**
 * Bold, italic, strikethrough, highlight and underline as what each letter
 * *has*, rather than as characters in the text.
 *
 * `markerToggle.ts` puts a pair of markers round what is selected, which is
 * right for a word and wrong as soon as the selection half covers something
 * else: `**bold** more` with its last letters and `more` highlighted came out
 * as `**bo==ld** more==`, which Markdown reads as neither. Reported as "I
 * encapsulate a group of text and it just doesn't work" (Dev2, 2026-12-30).
 *
 * So the note is read here into letters with styles, before and after. A
 * simple plan is kept when it did what was asked and nothing else
 * (`changesOnly`); otherwise the line is written again from its letters
 * (`restyle`), closing and opening whatever has to be for it to be Markdown.
 *
 * Pure over strings, like `markerToggle.ts`.
 */

import { GFM, parser as markdownParser } from "@lezer/markdown";
import { highlightGrammar } from "../livePreview/highlightGrammar";
import { underlineGrammar } from "../livePreview/underlineGrammar";

export interface Piece {
  readonly from: number;
  readonly to: number;
}

/** The editor's own reading (`livePreview/language.ts`): a `---` right under words is a rule, not a heading. */
export const inlineParser = markdownParser.configure([GFM, highlightGrammar, underlineGrammar, { remove: ["SetextHeading"] }]);

const BOLD = 1;
const ITALIC = 2;
const STRIKE = 4;
const HIGHLIGHT = 8;
const UNDERLINE = 16;
const ALL = [BOLD, ITALIC, STRIKE, HIGHLIGHT, UNDERLINE];

const STYLE_OF: Readonly<Record<string, number>> = {
  StrongEmphasis: BOLD,
  Emphasis: ITALIC,
  Strikethrough: STRIKE,
  Highlight: HIGHLIGHT,
  Underline: UNDERLINE,
};

const MARKS: Readonly<Record<number, readonly [string, string]>> = {
  [BOLD]: ["**", "**"],
  [ITALIC]: ["*", "*"],
  [STRIKE]: ["~~", "~~"],
  [HIGHLIGHT]: ["==", "=="],
  [UNDERLINE]: ["<u>", "</u>"],
};

/** The style a marker writes, or `null` for one that is not a style of letters (a code span). */
export function styleBit(marker: string): number | null {
  const bit = { "**": BOLD, __: BOLD, "*": ITALIC, _: ITALIC, "~~": STRIKE, "==": HIGHLIGHT, "<u>": UNDERLINE }[marker];
  return bit ?? null;
}

/** Read whole: a style goes round one of these, never into part of it. */
const WHOLE = new Set(["InlineCode", "Link", "Image", "Autolink", "URL", "HTMLTag", "Comment", "ProcessingInstruction", "Escape", "Entity"]);

/** A letter, or something read whole, and the styles on it. Markers are not here. */
export interface Unit extends Piece {
  readonly style: number;
  readonly text: string;
}

/** The units of `text`. */
export function unitsOf(text: string): Unit[] {
  const style = new Uint8Array(text.length);
  const mark = new Uint8Array(text.length);
  /** Where the thing read whole at an offset ends, or 0. */
  const whole = new Uint32Array(text.length);
  const taken = new Uint32Array(text.length);
  const take = (from: number, to: number): void => {
    whole[from] = to;
    taken.fill(to, from, to);
  };
  for (const link of text.matchAll(/!?\[\[[^[\]\n]+\]\]/g)) take(link.index, link.index + link[0].length);
  inlineParser.parse(text).iterate({
    enter(node) {
      if (node.to > node.from && taken[node.from]! >= node.to) return false;
      if (WHOLE.has(node.name)) {
        take(node.from, node.to);
        return false;
      }
      // Bold that runs on to a quote's next line is not on its `>`.
      if (node.name === "QuoteMark") style.fill(0, node.from, node.to);
      const bit = STYLE_OF[node.name];
      if (bit === undefined) return undefined;
      for (let at = node.from; at < node.to; at += 1) style[at]! |= bit;
      for (const child of [node.node.firstChild, node.node.lastChild]) {
        if (child !== null) mark.fill(1, child.from, child.to);
      }
      return undefined;
    },
  });
  const units: Unit[] = [];
  for (let at = 0; at < text.length; ) {
    const to = whole[at]! > at ? whole[at]! : at + 1;
    if (mark[at] === 0 || to > at + 1) units.push({ from: at, to, style: style[at]!, text: text.slice(at, to) });
    at = to;
  }
  return units;
}

const isBlank = (unit: Unit): boolean => unit.text.trim() === "";

const within = (unit: Piece, pieces: readonly Piece[]): boolean => pieces.some((piece) => unit.from < piece.to && unit.to > piece.from);

/** `pieces` out to the edges of what they touch: all of a link that is half selected, and none of a marker. */
export function toUnits(text: string, pieces: readonly Piece[]): Piece[] {
  const units = unitsOf(text).filter((unit) => !isBlank(unit));
  return pieces.flatMap((piece) => {
    const chosen = units.filter((unit) => within(unit, [piece]));
    return chosen.length === 0 ? [] : [{ from: chosen[0]!.from, to: chosen[chosen.length - 1]!.to }];
  });
}

/** Whether the characters at `at` are ordinary text: not a marker, nor inside code or a link. */
export function plainAt(text: string, at: number, length: number): boolean {
  return unitsOf(text).filter((unit) => unit.from >= at && unit.to <= at + length).length === length;
}

/** Whether every letter in `pieces` has the style. */
export function allStyled(text: string, pieces: readonly Piece[], bit: number): boolean {
  const chosen = unitsOf(text).filter((unit) => !isBlank(unit) && within(unit, pieces));
  return chosen.length > 0 && chosen.every((unit) => (unit.style & bit) !== 0);
}

/**
 * Whether `after` is `before` with the style on (or off) in `pieces` and
 * nothing else different: the same letters, and every other style as it was.
 * Spaces are not asked about, because a style never starts or ends on one.
 */
export function changesOnly(before: string, after: string, pieces: readonly Piece[], bit: number, on: boolean): boolean {
  const was = unitsOf(before);
  const now = unitsOf(after);
  if (was.length !== now.length) return false;
  return was.every((unit, index) => {
    const other = now[index]!;
    if (unit.text !== other.text) return false;
    if (isBlank(unit)) return true;
    const wanted = !within(unit, pieces) ? unit.style : on ? unit.style | bit : unit.style & ~bit;
    return other.style === wanted;
  });
}

interface Rewrite {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}

/** Whether `text` reads as exactly these letters with these styles. `null` for a style is any. */
export function readsAs(text: string, wanted: readonly Letter[]): boolean {
  const units = unitsOf(text);
  return units.length === wanted.length && units.every((unit, index) => {
    const { text: letter, style } = wanted[index]!;
    return unit.text === letter && (style === null || isBlank(unit) || unit.style === style);
  });
}

export interface Letter {
  readonly text: string;
  readonly style: number | null;
}

/** Letters with styles as Markdown, and where each starts, or `null` when no way of writing them reads back the same. */
export function writeLetters(letters: readonly Letter[]): { text: string; at: number[] } | null {
  for (const [italic, , whole] of VARIANTS) {
    let text = "";
    const at: number[] = [];
    let line: Unit[] = [];
    const flush = (): void => {
      const written = write(line, italic, 0, whole);
      at.push(...written.places.map((place) => text.length + place.at));
      text += written.text;
      line = [];
    };
    for (const letter of letters) {
      if (letter.text === "\n") {
        flush();
        at.push(text.length);
        text += "\n";
      } else {
        line.push({ from: 0, to: 0, text: letter.text, style: letter.style ?? 0 });
      }
    }
    flush();
    if (readsAs(text, letters)) return { text, at };
  }
  return null;
}

const PUNCTUATION = /^[\p{P}\p{S}]$/u;

/**
 * The same words without the quote mark, bracket or stop at one end or both.
 * `**"yes"**no` is asterisks in Markdown, and `"**yes**"no` is bold: where a
 * letter follows a closing mark, the mark has to follow a letter too.
 */
function* narrower(text: string, piece: Piece): Generator<Piece> {
  yield piece;
  let { from, to } = piece;
  while (from < to && PUNCTUATION.test(text[from]!)) from += 1;
  while (to > from && PUNCTUATION.test(text[to - 1]!)) to -= 1;
  if (from === to) return;
  yield { from: piece.from, to };
  yield { from, to: piece.to };
  yield { from, to };
}

type WordsFrom = (lineFrom: number, lineTo: number) => number;

/** `rewrite`, giving up punctuation at the ends of a piece where it stands in the way. */
export function restyle(text: string, pieces: readonly Piece[], bit: number, on: boolean, wordsFrom: WordsFrom): Restyled | null {
  const all = rewrite(text, pieces, bit, on, wordsFrom);
  if (all !== null) return all;
  const fits: Piece[] = [];
  for (const piece of pieces) {
    for (const tried of narrower(text, piece)) {
      if (rewrite(text, [tried], bit, on, wordsFrom) === null) continue;
      fits.push(tried);
      break;
    }
  }
  return fits.length === 0 ? null : rewrite(text, fits, bit, on, wordsFrom);
}

export interface Restyled {
  readonly changes: readonly Rewrite[];
  readonly from: number;
  readonly to: number;
}

/**
 * The lines `pieces` are in, written again with the style on or off in them,
 * and where the pieces start and end afterwards. `null` when no way of writing
 * it reads back as what was asked.
 *
 * `wordsFrom` is where a line's own words start, after its bullet or its `#`.
 */
/** The ways to write a line, best first: the italic mark, whether the new style goes inside, and `whole` in `write`. */
const VARIANTS = ["*", "_"].flatMap((italic) => [true, false].flatMap((whole) => [false, true].map((inner) => [italic, inner, whole] as const)));

/** Drawn through spaces too, so a gap in one shows. */
const RUNS = HIGHLIGHT | UNDERLINE | STRIKE;

function rewrite(text: string, pieces: readonly Piece[], bit: number, on: boolean, wordsFrom: WordsFrom): Restyled | null {
  const units = unitsOf(text).map((unit) => ({
    ...unit,
    style: !within(unit, pieces) ? unit.style : on ? unit.style | bit : unit.style & ~bit,
  }));
  // `**==word==**` and `==**word**==` say one thing, and beside a letter only one of them may be Markdown.
  for (const [italic, inner, whole] of VARIANTS) {
    const changes: Rewrite[] = [];
    let from = -1;
    let to = -1;
    let moved = 0;
    const lines = new Set(pieces.map((piece) => text.lastIndexOf("\n", piece.from - 1) + 1));
    // A style that ran over a line break is closed on every line it was on.
    const reach = linesTouched(text, units, lines);
    for (const lineFrom of reach) {
      const end = text.indexOf("\n", lineFrom);
      const lineTo = end === -1 ? text.length : end;
      const start = wordsFrom(lineFrom, lineTo);
      const written = write(units.filter((unit) => unit.from >= start && unit.to <= lineTo), italic, inner ? bit : 0, whole);
      for (const [index, place] of written.places.entries()) {
        if (!within(place.unit, pieces) || isBlank(place.unit)) continue;
        if (from === -1) from = start + moved + place.at;
        to = start + moved + written.places[index]!.at + place.unit.text.length;
      }
      changes.push({ from: start, to: lineTo, insert: written.text });
      moved += written.text.length - (lineTo - start);
    }
    let after = text;
    for (const change of [...changes].reverse()) after = after.slice(0, change.from) + change.insert + after.slice(change.to);
    if (from !== -1 && changesOnly(text, after, pieces, bit, on)) return { changes, from, to };
  }
  return null;
}

/** `lines`, and every line a style on one of them carries on to or from, in order. */
function linesTouched(text: string, units: readonly Unit[], lines: ReadonlySet<number>): number[] {
  const out = new Set(lines);
  const breaks = units.filter((unit) => unit.text === "\n");
  let grew = true;
  while (grew) {
    grew = false;
    for (const unit of breaks) {
      if (unit.style === 0) continue;
      const above = text.lastIndexOf("\n", unit.from - 1) + 1;
      if (out.has(above) === out.has(unit.to)) continue;
      out.add(above);
      out.add(unit.to);
      grew = true;
    }
  }
  return [...out].sort((a, b) => a - b);
}

/**
 * One line's units as Markdown, and where each landed. `inner` goes inside a style that
 * covers the same words. `whole` breaks a bold that ends inside a highlight, rather than the highlight.
 */
function write(units: readonly Unit[], italic: string, inner: number, whole: boolean): { text: string; places: { unit: Unit; at: number }[] } {
  // A style never starts or ends on a space: `**word **` is four asterisks.
  const styles = units.map((unit) => unit.style);
  for (const bit of ALL) {
    for (let at = 0; at < units.length; at += 1) {
      if ((styles[at]! & bit) === 0 || !isBlank(units[at]!)) continue;
      let end = at;
      while (end < units.length && isBlank(units[end]!) && (styles[end]! & bit) !== 0) end += 1;
      const opens = at === 0 || (styles[at - 1]! & bit) === 0;
      const closes = end === units.length || (styles[end]! & bit) === 0;
      if (opens || closes) for (let index = at; index < end; index += 1) styles[index]! &= ~bit;
      at = end - 1;
    }
  }
  const until = (at: number, bit: number): number => {
    let end = at;
    while (end < units.length && (styles[end]! & bit) !== 0) end += 1;
    return end;
  };
  const marks = (bit: number): readonly [string, string] => (bit === ITALIC ? [italic, italic] : MARKS[bit]!);
  let text = "";
  const open: number[] = [];
  const places: { unit: Unit; at: number }[] = [];
  units.forEach((unit, at) => {
    const wanted = styles[at]!;
    while (open.some((bit) => (wanted & bit) === 0)) text += marks(open.pop()!)[1];
    // Opening before a space would not be Markdown; the next letter does it.
    const missing = (): number[] => (isBlank(unit) ? [] : ALL.filter((bit) => (wanted & bit) !== 0 && !open.includes(bit)));
    const runs = missing().filter((bit) => (bit & RUNS) !== 0);
    while (whole && open.length > 0 && runs.some((bit) => until(at, bit) > until(at, open[open.length - 1]!))) text += marks(open.pop()!)[1];
    const starting = missing();
    // The one that goes on longest goes outside, so it need not be broken.
    starting.sort((a, b) => until(at, b) - until(at, a) || Number(a === inner) - Number(b === inner));
    for (const bit of starting) {
      text += marks(bit)[0];
      open.push(bit);
    }
    places.push({ unit, at: text.length });
    text += unit.text;
  });
  while (open.length > 0) text += marks(open.pop()!)[1];
  return { text, places };
}

const NOT_PROSE = new Set(["FencedCode", "CodeBlock", "HTMLBlock", "CommentBlock", "ProcessingInstructionBlock", "HorizontalRule", "LinkReference"]);

/**
 * What a selection can put a style on: `pieces`, less code, rules and metadata,
 * and a table's rows cut into their cells. Markers round a fence or a row of
 * pipes stop it being one.
 */
export function proseOnly(text: string, pieces: readonly Piece[]): Piece[] {
  const first = pieces[0];
  const last = pieces[pieces.length - 1];
  if (first === undefined || last === undefined) return [];
  const barred: Piece[] = [];
  const tables: { from: number; to: number; cells: Piece[] }[] = [];
  inlineParser.parse(text).iterate({
    enter(node) {
      if (node.from > last.to || node.to < first.from) return false;
      if (NOT_PROSE.has(node.name)) barred.push({ from: node.from, to: node.to });
      if (node.name === "Table") tables.push({ from: node.from, to: node.to, cells: [] });
      if (node.name === "TableCell") tables[tables.length - 1]?.cells.push({ from: node.from, to: node.to });
      return undefined;
    },
  });
  return pieces.flatMap((piece) => {
    if (within(piece, barred)) return [];
    const table = tables.find((each) => piece.from < each.to && piece.to > each.from);
    if (table === undefined) return [piece];
    return table.cells
      .map((cell) => ({ from: Math.max(cell.from, piece.from), to: Math.min(cell.to, piece.to) }))
      .filter((cell) => cell.from < cell.to);
  });
}
