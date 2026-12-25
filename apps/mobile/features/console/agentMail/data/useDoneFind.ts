/** Finding a done topic in the open chat by its words: what is typed, and the rows the server answers with. */

import { useCallback, useEffect, useRef, useState } from "react";
import type { MailApi, PeopleMap, ThreadRow } from "./types";
import { join } from "./words";

/** How long after the last key it is asked, and the fewest letters worth asking for: as the page's own search. */
const WAIT_MS = 150;
const LEAST = 2;

interface Found {
  q: string;
  rows: ThreadRow[];
  next: string | null;
  people: PeopleMap;
}

export interface DoneFind {
  /** The field is showing. */
  on: boolean;
  q: string;
  /** What matched, newest first, or null while there is nothing to show for it: the whole list stays. */
  rows: readonly ThreadRow[] | null;
  /** The names in those rows. */
  people: PeopleMap;
  failed: boolean;
  /** The words have changed since what is drawn, or more is on its way. */
  loading: boolean;
  toggle: () => void;
  type: (q: string) => void;
  more: () => void;
  retry: () => void;
}

const NONE: Found = { q: "", rows: [], next: null, people: {} };

/** `chat` is the one whose Done is showing, or null: leaving it, or going to another, puts the search away. */
export function useDoneFind(api: Pick<MailApi, "threads">, chat: string | null): DoneFind {
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Found>(NONE);
  const [failed, setFailed] = useState(false);
  const [paging, setPaging] = useState(false);
  const [again, setAgain] = useState(0);
  const on = chat !== null && open === chat;
  const words = on ? q.trim() : "";
  const asks = words.length >= LEAST;
  // What was asked last; an older answer that lands after it is dropped.
  const asked = useRef(0);
  const reset = useCallback(() => {
    asked.current += 1;
    setQ("");
    setFound(NONE);
    setFailed(false);
    setPaging(false);
  }, []);
  useEffect(() => {
    setOpen(null);
    reset();
  }, [chat, reset]);
  useEffect(() => {
    const turn = (asked.current += 1);
    setPaging(false);
    setFailed(false);
    if (!asks) return setFound(NONE);
    const timer = setTimeout(
      () =>
        void api.threads(chat!, { closed: true, q: words }).then(
          (page) => turn === asked.current && setFound({ q: words, rows: page.threads, next: page.next, people: page.people ?? {} }),
          () => turn === asked.current && setFailed(true),
        ),
      WAIT_MS,
    );
    return () => clearTimeout(timer);
  }, [api, chat, words, asks, again]);
  const settled = found.q === words;
  return {
    on,
    q: on ? q : "",
    // The last answer stays while the next is asked, so the list doesn't blink between letters.
    rows: !asks || found.q === "" ? null : found.rows,
    people: found.people,
    failed,
    loading: asks && !failed && (!settled || paging),
    toggle: () => {
      reset();
      setOpen(on ? null : chat);
    },
    type: setQ,
    more: () => {
      if (!settled || paging || found.next === null) return;
      const turn = asked.current;
      setPaging(true);
      void api.threads(chat!, { closed: true, q: words, next: found.next }).then(
        (page) => {
          if (turn !== asked.current) return;
          setFound((had) => ({ ...had, rows: join(had.rows, page.threads, (each) => each.thread), next: page.next, people: { ...had.people, ...page.people } }));
          setPaging(false);
        },
        () => turn === asked.current && setPaging(false),
      );
    },
    retry: () => setAgain((was) => was + 1),
  };
}
