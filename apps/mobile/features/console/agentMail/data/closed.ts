/**
 * The asks others closed for the reader (SUPA-292), and opening one again. Read when the list is opened, not with the
 * page: nothing on Agent Mail's first screen needs it.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { MailApi, ClosedRow, PeopleMap } from "./types";
import { join } from "./words";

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

const NOTHING: ClosedAsks = { rows: null, people: {}, next: null, loading: false, failed: false, reopened: {} };
export const NOT_REOPENED = "That didn’t open again. Try again in a moment.";
const askKey = (row: ClosedRow) => row.ask;

/** `on`: the list is on screen. `changed` is anything that changes when the asks do; the list is then read again. */
export function useClosedAsks(api: MailApi, on: boolean, changed: unknown, onSeen: () => void): { closed: ClosedAsks; read: (more?: boolean) => Promise<void>; reopen: (ask: string) => Promise<boolean> } {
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

  const reopen = useCallback(
    async (ask: string) => {
      if (held.current.reopened[ask]?.state === "opening") return false;
      const mark = (how: Reopened) => setClosed((had) => ({ ...had, reopened: { ...had.reopened, [ask]: how } }));
      mark({ state: "opening" });
      const problem = await api.reopen(ask).catch(() => NOT_REOPENED);
      mark(problem === null ? { state: "open" } : { state: "failed", problem });
      return problem === null;
    },
    [api],
  );

  return { closed, read, reopen };
}
