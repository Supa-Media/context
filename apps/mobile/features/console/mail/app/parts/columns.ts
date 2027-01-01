/**
 * How wide the page's columns are: the chat list, the threads beside an open one, and the details panel. A person drags
 * each, and this device keeps what they chose.
 *
 * What is kept is what was asked for. What is drawn is that, held to what the window has room for, so a narrow window
 * squeezes a column without forgetting its width.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { openStore } from "../../../../offline/store";

/** The chat list as faces alone. */
export const FACES_WIDTH = 72;
/** Dragged narrower than this, the list becomes faces; dragged wider, it is a list again. */
const FOLD_AT = 150;
const LIST = { rest: 300, min: 220, max: 460 };
const TOPICS = { rest: 340, min: 240 };
const SIDE = { rest: 300, min: 260, max: 520 };
const STEP = 24;
/** Narrower than this a thread takes the middle whole, its topics a step back. */
export const SPLIT_FROM = 900;
/** Narrower than this the page is one column at a time, as on a phone. A computer's narrow window can be. */
export const ACROSS_FROM = 620;
/** What the open thread always keeps, and what a chat keeps beside its details. */
const THREAD_MIN = 360;
const MIDDLE_MIN = 320;

export interface Columns {
  list: number;
  /** The list is faces alone. `list` stays the width it opens back to. */
  faces: boolean;
  topics: number;
  side: number;
}
export type Column = "list" | "topics" | "side";

export const RESTING: Columns = { list: LIST.rest, faces: false, topics: TOPICS.rest, side: SIDE.rest };
const KEY = "context.mail-columns.v1";

const between = (value: number, min: number, max: number) => Math.round(Math.min(Math.max(value, min), Math.max(min, max)));

/** The columns as drawn in a page this wide. `full`: a list is being searched or written from, so it can't be faces. */
export function fitColumns(asked: Columns, page: number, across: boolean, full = false): Columns {
  const faces = asked.faces && !full;
  const list = faces ? FACES_WIDTH : between(asked.list, LIST.min, Math.min(LIST.max, page - (across ? TOPICS.min + THREAD_MIN : MIDDLE_MIN)));
  const rest = page - list;
  return { list, faces, topics: between(asked.topics, TOPICS.min, rest - THREAD_MIN), side: between(asked.side, SIDE.min, Math.min(SIDE.max, rest - MIDDLE_MIN)) };
}

/** One column dragged to `to`, before the window has its say. */
export function dragColumn(was: Columns, column: Column, to: number): Columns {
  if (column === "topics") return { ...was, topics: Math.max(TOPICS.min, Math.round(to)) };
  if (column === "side") return { ...was, side: between(to, SIDE.min, SIDE.max) };
  return to < FOLD_AT ? { ...was, faces: true } : { ...was, faces: false, list: between(to, LIST.min, LIST.max) };
}

/** One press of an arrow key: a step wider (1) or narrower (-1) than `drawn`. The list steps to faces and back. */
export function stepColumn(was: Columns, column: Column, drawn: number, way: 1 | -1): Columns {
  if (column === "list" && was.faces) return way > 0 ? { ...was, faces: false } : was;
  if (column === "list" && way < 0 && drawn <= LIST.min) return { ...was, faces: true };
  return dragColumn(was, column, drawn + way * STEP);
}

/** What was kept, or the resting widths where that is missing or unreadable. */
export function readColumns(raw: string | null | undefined): Columns {
  try {
    const kept = JSON.parse(raw ?? "null") as Partial<Record<keyof Columns, unknown>> | null;
    const width = (value: unknown, rest: number) => (typeof value === "number" && Number.isFinite(value) ? value : rest);
    if (kept === null || typeof kept !== "object") return RESTING;
    const sized = (["list", "topics", "side"] as const).reduce((next, each) => dragColumn(next, each, width(kept[each], RESTING[each])), RESTING);
    return { ...sized, faces: kept.faces === true };
  } catch {
    return RESTING;
  }
}

/** The web answers at once, so the page opens at its widths instead of moving to them. */
function peek(): Columns | null {
  try {
    const raw = (globalThis as { localStorage?: Storage }).localStorage?.getItem(KEY);
    return raw == null ? null : readColumns(raw);
  } catch {
    return null;
  }
}

export function useColumns(): { columns: Columns; drag: (column: Column, to: number) => void; step: (column: Column, drawn: number, way: 1 | -1) => void; keep: () => void } {
  const [columns, setColumns] = useState(() => peek() ?? RESTING);
  const live = useRef(columns);
  const touched = useRef(false);
  /** The columns as the drag under way found them. */
  const began = useRef<Columns | null>(null);
  const show = useCallback((next: Columns) => {
    live.current = next;
    setColumns(next);
  }, []);
  useEffect(() => {
    let here = true;
    void openStore().get(KEY).then((raw) => {
      if (here && !touched.current && raw !== null) show(readColumns(raw));
    });
    return () => {
      here = false;
    };
  }, [show]);
  const drag = useCallback((column: Column, to: number) => {
    touched.current = true;
    began.current ??= live.current;
    const next = dragColumn(live.current, column, to);
    // The way to faces passes every narrower width; the list opens back to the one the drag began at.
    show(next.faces && !began.current.faces ? { ...next, list: began.current.list } : next);
  }, [show]);
  const step = useCallback((column: Column, drawn: number, way: 1 | -1) => {
    touched.current = true;
    show(stepColumn(live.current, column, drawn, way));
  }, [show]);
  // A device that will not keep it still shows it until the page closes.
  const keep = useCallback(() => {
    began.current = null;
    void openStore().set(KEY, JSON.stringify(live.current)).catch(() => {});
  }, []);
  return { columns, drag, step, keep };
}
