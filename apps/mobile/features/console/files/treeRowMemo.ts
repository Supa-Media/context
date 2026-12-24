import { useMemo, useRef } from "react";
import type { TreeRow } from "./tree";

/**
 * What lets a tree row skip a redraw that would draw the same row.
 *
 * Every press in the sidebar, every note opened and every listing that lands
 * draws the tree again, and it used to draw every row in it. Timed in Chromium
 * on a cloud machine, a press on a folder took about 85 ms to show with 250
 * more rows open and 270 ms with 1,000; skipping the rows that came out the
 * same makes that about 40 and 75. The rows are built fresh each time
 * (`buildTreeRows`), and so is every handler, so nothing about a row's props
 * was ever equal to last time's.
 *
 * Two halves, then: rows are compared by what they say, and handlers are made
 * the same from one draw to the next while still doing what the newest ones do.
 */

/** Whether two rows say the same thing. Every field of a `TreeRow` is a plain value. */
export function sameRow(a: TreeRow, b: TreeRow): boolean {
  if (a === b) return true;
  const keys = Object.keys(a) as (keyof TreeRow)[];
  return keys.length === Object.keys(b).length && keys.every((key) => Object.is(a[key], b[key]));
}

/** `React.memo`'s question for a row: every prop the same, and `row` by what it says. */
export function sameRowProps<P extends { row: TreeRow }>(a: Readonly<P>, b: Readonly<P>): boolean {
  const keys = Object.keys(a) as (keyof P)[];
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => (key === "row" ? sameRow(a.row, b.row) : Object.is(a[key], b[key])));
}

type Handlers = Record<string, ((...args: never[]) => unknown) | undefined>;

/**
 * The same functions from one draw to the next, each calling the newest one
 * it was given. An absent handler stays absent, because a row draws
 * differently without one (no menu, no icon picker), so the set is made again
 * only when which ones are there changes.
 */
export function useSteadyHandlers<T extends Handlers>(handlers: T): T {
  const latest = useRef(handlers);
  latest.current = handlers;
  const present = Object.keys(handlers)
    .filter((name) => handlers[name] !== undefined)
    .sort()
    .join(" ");
  return useMemo(() => {
    const steady: Handlers = {};
    for (const name of present === "" ? [] : present.split(" ")) {
      steady[name] = (...args: never[]) => latest.current[name]?.(...args);
    }
    return steady as T;
  }, [present]);
}
