/**
 * A sheet's cell comments, as `SheetView` holds them: the threads read from the file, the cells they mark, the
 * cell whose thread is open, and the keys that open one (⌘M to comment, ⌘L to ask Tex, Esc to close), as a
 * note's words have them (`comments/seltool.ts`). The comment UI itself is `CellComments`.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import type { View } from "react-native";
import type { OpenCell } from "./cellCommentsProps";
import { takeWantedThread, useThreadAsks } from "../comments/wantedThread";
import { cellThreadsOf, markedCells, threadById, threadOn, type CellThread } from "./cellNotes";

interface SheetShape {
  columns: { name: string; type: string }[];
  rows: Record<string, string>[];
}

export function useCellComments(
  parsed: SheetShape,
  path: string,
  selection: { row: number; col: string } | null,
  can: { comment: boolean; tex: boolean },
) {
  const threads: CellThread[] = useMemo(() => cellThreadsOf({ columns: parsed.columns, rows: parsed.rows }), [parsed]);
  const marked = useMemo(() => markedCells(threads), [threads]);
  const [open, setOpen] = useState<OpenCell | null>(null);
  useEffect(() => setOpen(null), [path]);

  /** Open the selected cell's thread, or start one there, prefilled "@Tex " for Tex. */
  const start = (withTex: boolean) => {
    if (!selection) return;
    const onCell = threadOn(threads, selection.row, selection.col);
    const live = onCell !== null && onCell.thread.status === "open" ? onCell.thread.id : null;
    if (live === null && !can.comment) return;
    setOpen({ row: selection.row, column: selection.col, thread: live, prefill: withTex && live === null && can.tex ? "@Tex " : "" });
  };

  /** A cell was pressed: a pointer opens its open thread; a phone opens it from the cell's chip, since its taps already select and edit. */
  const pressed = (row: number, col: string, touch: boolean) => {
    const onCell = threadOn(threads, row, col);
    if (!touch && onCell !== null && onCell.thread.status === "open") setOpen({ row, column: col, thread: onCell.thread.id, prefill: "" });
    else if (open !== null) setOpen(null);
  };

  /** ⌘M comments on the selected cell and ⌘L asks Tex there; Esc closes the open thread. True when the key was taken. */
  const onKey = (e: KeyboardEvent): boolean => {
    const key = e.key.toLowerCase();
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (key === "m" || key === "l") && selection) {
      e.preventDefault();
      start(key === "l");
      return true;
    }
    if (e.key === "Escape" && open !== null) {
      e.preventDefault();
      setOpen(null);
      return true;
    }
    return false;
  };

  return { threads, marked, open, setOpen, start, pressed, onKey };
}

/** A thread asked for from Agent Mail opens once this sheet holds it, as a note's does (`comments/wantedThread.ts`). Called after the sheet's own reset for a new path, which would close it again. `show` answers how to stop. */
export function useWantedCell(path: string, threads: readonly CellThread[], show: (at: CellThread) => () => void): void {
  const stop = useRef<(() => void) | null>(null);
  const asks = useThreadAsks();
  useEffect(() => () => stop.current?.(), [path]);
  useEffect(() => {
    const wanted = takeWantedThread(path, (id) => threadById(threads, id) !== null);
    const at = wanted === null ? null : threadById(threads, wanted);
    if (at === null) return;
    stop.current?.();
    stop.current = show(at);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `show` is this render's; only a new sheet, thread or ask looks again
  }, [path, threads, asks]);
}

/** The drawn cell for a row and column, found by the key the grid writes on it (`SheetGrid`'s `dataSet`). */
export function cellNodeIn(root: View | null, row: number, column: string): HTMLElement | null {
  const node = root as unknown as HTMLElement | null;
  if (node === null || typeof node.querySelector !== "function") return null;
  const key = `${row}\t${column}`.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return node.querySelector<HTMLElement>(`[data-sheet-cell="${key}"]`);
}

/** How long a cell far down a long sheet is waited for. */
const WAIT_MS = 10_000;
/** How often the list is moved again toward a row it has not drawn: it draws a few more each time. */
const MOVE_MS = 100;
/** What says the person is going elsewhere. */
const ELSEWHERE = ["pointerdown", "wheel", "keydown"];

/**
 * Bring a cell to the middle of what scrolls it, then `open` what is on it. The grid draws only the rows near the
 * screen, so `toward` moves it to the cell's row until the cell is drawn; `toward` answers false while the grid does not
 * know its own width, since its columns move once it does, and is told when the wait is over. Nothing opens beside a cell that isn't there. A press, a
 * scroll or a key meanwhile is the person going elsewhere, and ends the wait; so does calling what this answers.
 */
export function openAtCell(cell: () => HTMLElement | null, toward: (there: boolean) => boolean, open: () => void): () => void {
  if (typeof document === "undefined") return () => {};
  const until = Date.now() + WAIT_MS;
  let moved = 0;
  let ready = false;
  let frame = 0;
  const stop = () => {
    cancelAnimationFrame(frame);
    toward(true);
    for (const each of ELSEWHERE) document.removeEventListener(each, stop, true);
  };
  const look = () => {
    const now = Date.now();
    const node = ready ? cell() : null;
    if (node !== null) {
      stop();
      node.scrollIntoView?.({ block: "center", inline: "center" });
      open();
      return;
    }
    if (now >= until) return stop();
    if (!ready || now - moved >= MOVE_MS) {
      ready = toward(false);
      moved = now;
    }
    frame = requestAnimationFrame(look);
  };
  for (const each of ELSEWHERE) document.addEventListener(each, stop, { capture: true, passive: true });
  frame = requestAnimationFrame(look);
  return stop;
}
