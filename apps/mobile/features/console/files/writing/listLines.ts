/**
 * A list as lines of text: nesting an item, taking it back out, and keeping
 * its numbers counting.
 *
 * Pure over strings, so each rule can be read and tested without an editor.
 * `writingKeys.ts` turns the answers into transactions.
 *
 * An item's place is where its *words* start, not a fixed two spaces: a child
 * of `- a` starts under the `a`, and a child of `1. a` one column further in.
 * Two spaces under a number is not a child in Markdown, so Tab on `2. b` used
 * to draw a nested item that was still the same list, still numbered 2.
 */

/** The markers a line opens with. Offsets are into the line's own text. */
export interface ItemLine {
  /** Quote markers in front of the list, `> `, or nothing. */
  readonly quote: string;
  /** The spaces or tabs in front of the marker. */
  readonly space: string;
  readonly marker: string;
  /** Where the marker starts. */
  readonly markerFrom: number;
  /** Where the words start: after the marker, its space, and a checkbox. */
  readonly wordsFrom: number;
  /** Whether a checkbox is part of what opens the line. */
  readonly task: boolean;
}

const ITEM = /^((?: {0,3}>[ \t]?)*)([ \t]*)([-*+]|\d{1,9}[.)])[ \t](\[[ xX]\][ \t])?/;

/** The list item this line starts, or `null`. */
export function itemLine(text: string): ItemLine | null {
  const match = ITEM.exec(text);
  if (match === null) return null;
  const quote = match[1]!;
  const space = match[2]!;
  return {
    quote,
    space,
    marker: match[3]!,
    markerFrom: quote.length + space.length,
    wordsFrom: match[0].length,
    task: match[4] !== undefined,
  };
}

/** The width of leading space, a tab reaching the next multiple of four. */
export function columns(space: string): number {
  let at = 0;
  for (const char of space) at += char === "\t" ? 4 - (at % 4) : 1;
  return at;
}

interface Row {
  readonly quote: string;
  readonly space: string;
  readonly rest: string;
  readonly at: number;
  readonly item: ItemLine | null;
}

function rowOf(text: string): Row {
  const item = itemLine(text);
  const quote = item?.quote ?? /^(?: {0,3}>[ \t]?)*/.exec(text)![0];
  const space = /^[ \t]*/.exec(text.slice(quote.length))![0];
  return { quote, space, rest: text.slice(quote.length + space.length), at: columns(space), item };
}

/** The column a child of this item starts at. */
const childAt = (row: Row): number => row.at + row.item!.marker.length + 1;

const blank = (row: Row): boolean => row.rest.trim() === "";

/** A line that ends the list: words at the margin that are not an item. */
const endsList = (row: Row): boolean => !blank(row) && row.item === null && row.at === 0;

/** The lines the list around `at` runs over, inclusive. `line` answers `null` past either end. */
export function listAround(line: (index: number) => string | null, at: number): { first: number; last: number } {
  const depth = (quote: string): number => quote.split(">").length;
  const quoted = depth(rowOf(line(at)!).quote);
  const inList = (index: number): boolean => {
    const text = line(index);
    if (text === null) return false;
    const row = rowOf(text);
    return depth(row.quote) === quoted && !endsList(row);
  };
  let first = at;
  let last = at;
  while (inList(first - 1)) first -= 1;
  while (inList(last + 1)) last += 1;
  while (first < at && blank(rowOf(line(first)!))) first += 1;
  while (last > at && blank(rowOf(line(last)!))) last -= 1;
  return { first, last };
}

/** The last line of the item at `index`, its children and its own further lines included. */
function subtreeEnd(lines: readonly string[], index: number): number {
  const from = rowOf(lines[index]!).at;
  let end = index;
  for (let next = index + 1; next < lines.length; next += 1) {
    const row = rowOf(lines[next]!);
    if (blank(row)) continue;
    if (row.at <= from) break;
    end = next;
  }
  return end;
}

/** Give a line's leading space a new start in place of the old one. */
function respace(text: string, was: string, now: string): string {
  const row = rowOf(text);
  if (blank(row)) return text;
  if (row.space.startsWith(was)) return row.quote + now + row.space.slice(was.length) + row.rest;
  return row.quote + " ".repeat(Math.max(0, row.at + columns(now) - columns(was))) + row.rest;
}

/** The space a nested item gets, or `null` where there is nothing to nest it under. */
function spaceInside(lines: readonly string[], index: number): string | null {
  const row = rowOf(lines[index]!);
  for (let above = index - 1; above >= 0; above -= 1) {
    const other = rowOf(lines[above]!);
    if (endsList(other)) break;
    if (other.item === null || other.at > row.at) continue;
    // It is already this one's first child: one more step has no parent.
    if (row.at >= childAt(other)) return null;
    // Line up with the children it already has, tabs and all.
    for (let below = above + 1; below < index; below += 1) {
      const child = rowOf(lines[below]!);
      if (child.item !== null && child.at >= childAt(other)) return child.space;
    }
    return other.space + " ".repeat(other.item.marker.length + 1);
  }
  // The first item of a list has nothing above it. One step in still draws as
  // a list; a second would make it a block of code.
  return row.at + 2 <= 3 ? row.space + "  " : null;
}

/** The space an item gets one level out, or `null` at the margin. */
function spaceOutside(lines: readonly string[], index: number): string | null {
  const row = rowOf(lines[index]!);
  if (row.at === 0) return null;
  for (let above = index - 1; above >= 0; above -= 1) {
    const other = rowOf(lines[above]!);
    if (endsList(other)) break;
    if (other.item !== null && other.at < row.at) return other.space;
  }
  return "";
}

/**
 * The list with the items on lines `from`…`to` one level in or out, children
 * coming along, and its numbers put right.
 */
export function shiftItems(source: readonly string[], from: number, to: number, inward: boolean): string[] {
  const lines = [...source];
  const moved = new Set<number>();
  for (let index = from; index <= to; index += 1) {
    const row = rowOf(lines[index]!);
    if (row.item === null) continue;
    const end = subtreeEnd(lines, index);
    const now = inward ? spaceInside(lines, index) : spaceOutside(lines, index);
    if (now !== null) {
      for (let line = index; line <= end; line += 1) lines[line] = respace(lines[line]!, row.space, now);
      moved.add(index);
    }
    index = end;
  }
  return moved.size === 0 ? lines : renumber(lines, moved, { only: countsUp(source) ? undefined : moved });
}

/**
 * Give an item another marker, in place. `9.` to `10.` moves its words over,
 * and what is under them has to move with them to stay under them.
 */
export function remark(lines: string[], index: number, marker: string): void {
  const text = lines[index]!;
  const { marker: was, markerFrom: at } = itemLine(text)!;
  const end = subtreeEnd(lines, index);
  lines[index] = text.slice(0, at) + marker + text.slice(at + was.length);
  const wider = marker.length - was.length;
  for (let below = index + 1; wider !== 0 && below <= end; below += 1) {
    const under = rowOf(lines[below]!);
    if (blank(under) || under.space.includes("\t")) continue;
    lines[below] = under.quote + " ".repeat(Math.max(0, under.at + wider)) + under.rest;
  }
}

interface Counted {
  /** The column its children start at. */
  readonly child: number;
  /** The number it had, the number it has now, and `.` or `)`. A bullet has none. */
  readonly was: number | null;
  readonly now: number | null;
  readonly ends: string;
  /** Every number in the list so far is the same one, `1. 1. 1.` */
  readonly flat: boolean;
}

/** Whether the item beside this one has the same number, as in a list written `1. 1. 1.` */
export function repeatsNumber(lines: readonly string[], index: number): boolean {
  const row = rowOf(lines[index]!);
  for (const step of [-1, 1]) {
    for (let at = index + step; at >= 0 && at < lines.length; at += step) {
      const other = rowOf(lines[at]!);
      if (endsList(other)) break;
      if (other.item === null || other.at > row.at) continue;
      if (other.at === row.at && other.item.marker === row.item!.marker) return true;
      break;
    }
  }
  return false;
}

/**
 * Numbered items counting up from the first of each list. `fresh` holds the
 * lines that have just become a different list's items: one that comes first
 * there starts at 1, or at `start` for the first line of all. A list numbered
 * `1. 1. 1.` on purpose stays that way.
 *
 * `only` is for a list numbered by hand, in years or clauses: the lines that
 * may get another number. Every other one is the writer's.
 */
export function renumber(
  source: readonly string[],
  fresh: ReadonlySet<number> = new Set(),
  { start, only }: { start?: number; only?: ReadonlySet<number> | undefined } = {},
): string[] {
  const lines = [...source];
  let open: Counted[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const row = rowOf(lines[index]!);
    if (row.item === null) {
      if (endsList(row)) open = [];
      continue;
    }
    let before: Counted | null = null;
    while (open.length > 0 && open[open.length - 1]!.child > row.at) before = open.pop()!;
    const { marker } = row.item;
    const ends = marker.slice(-1);
    const was = marker.length > 1 ? Number(marker.slice(0, -1)) : null;
    let now = was;
    let flat = was !== null;
    if (was !== null && (only === undefined || only.has(index))) {
      if (before !== null && before.now !== null && before.ends === ends) {
        flat = before.flat && before.was === was && !fresh.has(index);
        now = flat ? before.now : before.now + 1;
      } else if (fresh.has(index)) {
        now = 1;
      } else if (index === 0 && start !== undefined) {
        now = start;
      }
    }
    if (now !== was) remark(lines, index, `${now}${ends}`);
    const width = now === null ? marker.length : `${now}${ends}`.length;
    open.push({ child: row.at + width + 1, was, now, ends, flat });
  }
  return lines;
}

/** Whether the list's numbers already count, so keeping them counting changes nothing else. */
export function countsUp(lines: readonly string[]): boolean {
  return renumber(lines).every((line, index) => line === lines[index]);
}
