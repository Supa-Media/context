/**
 * The asks others closed for the reader (SUPA-292), and opening one again. Read when the list is opened, not with the
 * page: nothing on Agent Mail's first screen needs it.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AskResult, MailApi, ClosedRow, PeopleMap } from "./types";
import { join } from "./words";
import { NOT_REOPENED } from "./store";

/** How one Reopen went: on its way, done, or why not. */
export type Reopened = { state: "opening" } | { state: "open" } | { state: "failed"; problem: string };

export interface ClosedAsks {
  rows: ClosedRow[] | null;
  people: PeopleMap;
  next: string | null;
  loading: boolean;
  failed: boolean;
  /** By ask. A row opened again stays where it was, so nothing moves under a finger. */
  reopened: Readonly<Record<string, Reopened>>;
}

/** Picking rows of the list to open them together. */
export interface ClosedPicks {
  /** The rows picked that can still be opened. */
  picked: ReadonlySet<string>;
  /** Rows are being picked: one is, or Select was pressed. */
  picking: boolean;
  start(): void;
  pick(ask: string): void;
  pickAll(asks: readonly string[]): void;
  clear(): void;
  openPicked(): void;
  /** What opening several came to, for a few seconds. */
  said: string | null;
}

/** Few to a call, so a long list opens row by row and not all at its end. */
const AT_ONCE = 10;
/** How long the line that says what happened stays (UI guide, 6 motion). */
const SAID_MS = 8_000;

/** Whether a row can be opened again: not one that is open, or on its way. */
export const opens = (row: ClosedRow, how: Reopened | undefined): boolean => row.reopened === null && how?.state !== "open" && how?.state !== "opening";

const NOTHING: ClosedAsks = { rows: null, people: {}, next: null, loading: false, failed: false, reopened: {} };
const askKey = (row: ClosedRow) => row.ask;

/** `on`: the list is on screen. `changed` is anything that changes when the asks do; the list is then read again. */
export function useClosedAsks(api: MailApi, on: boolean, changed: unknown, onSeen: () => void): { closed: ClosedAsks; read: (more?: boolean) => Promise<void>; reopen: (asks: readonly string[]) => Promise<number>; picks: ClosedPicks } {
  const [closed, setClosed] = useState(NOTHING);
  const held = useRef(closed);
  held.current = closed;
  const turn = useRef(0);

  const read = useCallback(
    async (more = false) => {
      const was = held.current;
      if (more && (was.loading || was.next === null)) return;
      const mine = (turn.current += 1);
      setClosed((had) => ({ ...had, loading: true, failed: false }));
      try {
        const page = await api.closed(more ? was.next : null);
        if (turn.current !== mine) return;
        setClosed((had) => {
          const old = had.rows ?? [];
          const fresh = new Set(page.closed.map(askKey));
          // The first page alone must not take away what was reached by scrolling.
          const deeper = !more && page.next !== null && old.length > page.closed.length;
          const rows = more || deeper ? (more ? join(old, page.closed, askKey) : join(page.closed, old, askKey)) : page.closed;
          // What the read says of a row stands over what was pressed here.
          const reopened = Object.fromEntries(Object.entries(had.reopened).filter(([ask, each]) => each.state !== "open" || !fresh.has(ask)));
          return { rows, people: { ...had.people, ...page.people }, next: deeper ? had.next : page.next, loading: false, failed: false, reopened };
        });
      } catch {
        if (turn.current === mine) setClosed((had) => ({ ...had, loading: false, failed: true }));
      }
    },
    [api],
  );

  useEffect(() => {
    if (on) void read();
  }, [on, changed, read]);

  /** What was listed is seen, so Asks no longer counts it as new. */
  const newest = closed.rows?.[0]?.at ?? null;
  useEffect(() => {
    if (on && newest !== null) void api.seen("closed", newest).then(onSeen).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each newest row; `onSeen` may be a new function each time.
  }, [on, newest, api]);

  /** Opens these again, each row saying how its own went; answers how many opened. */
  const reopen = useCallback(
    async (asks: readonly string[]) => {
      const wanted = asks.filter((ask) => held.current.reopened[ask]?.state !== "opening");
      const mark = (some: readonly string[], how: (ask: string) => Reopened) => setClosed((had) => ({ ...had, reopened: { ...had.reopened, ...Object.fromEntries(some.map((ask) => [ask, how(ask)])) } }));
      mark(wanted, () => ({ state: "opening" }));
      let opened = 0;
      for (let from = 0; from < wanted.length; from += AT_ONCE) {
        const some = wanted.slice(from, from + AT_ONCE);
        const done = await api.reopenAsks(some).catch(() => null);
        const said = new Map<string, AskResult>(done?.ok ? done.results.map((one) => [one.ask, one]) : []);
        const otherwise = done === null || done.ok ? NOT_REOPENED : done.problem;
        const went = (ask: string) => ["reopened", "already"].includes(said.get(ask)?.outcome ?? "");
        mark(some, (ask) => (went(ask) ? { state: "open" } : { state: "failed", problem: said.get(ask)?.problem ?? otherwise }));
        opened += some.filter(went).length;
      }
      if (opened > 0) onSeen();
      return opened;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `onSeen` may be a new function each time.
    [api],
  );

  return { closed, read, reopen, picks: usePicks(closed, on, reopen) };
}

function usePicks(closed: ClosedAsks, on: boolean, reopen: (asks: readonly string[]) => Promise<number>): ClosedPicks {
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
  const [started, setStarted] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const { rows, reopened } = closed;
  const picked = useMemo(() => new Set((rows ?? []).filter((row) => marked.has(row.ask) && opens(row, reopened[row.ask])).map(askKey)), [rows, reopened, marked]);
  const clear = () => {
    setMarked(new Set());
    setStarted(false);
  };
  // Leaving the list lets go of what was picked in it.
  useEffect(() => {
    if (on) return;
    clear();
    setSaid(null);
  }, [on]);
  useEffect(() => {
    if (said === null) return;
    const timer = setTimeout(() => setSaid(null), SAID_MS);
    return () => clearTimeout(timer);
  }, [said]);
  const mark = (next: Iterable<string>) => {
    setSaid(null);
    setMarked(new Set(next));
  };
  return {
    picked,
    picking: started || picked.size > 0,
    start: () => setStarted(true),
    pick: (ask) => mark(picked.has(ask) ? [...picked].filter((each) => each !== ask) : [...picked, ask]),
    pickAll: (asks) => mark([...picked, ...asks]),
    clear,
    openPicked: () => {
      const asks = [...picked];
      clear();
      void reopen(asks).then((opened) => {
        const shut = asks.length - opened;
        const back = opened === 0 ? "" : `${opened} open again, back in Asks.`;
        setSaid(shut === 0 ? back : `${back} ${shut} stayed closed. ${shut === 1 ? "Its row says" : "Their rows say"} why.`.trim());
      });
    },
    said,
  };
}
