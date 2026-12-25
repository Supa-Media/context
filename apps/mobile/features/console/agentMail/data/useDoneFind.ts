/** Finding a done topic in the open chat by its words: what is typed, and the rows the server answers with. */

import { useCallback, useEffect, useRef, useState } from "react";
import type { MailApi, PeopleMap, ThreadRow } from "./types";
import { join } from "./words";

/** How long after the last key it is asked, and the fewest letters worth asking for: as the page's own search. */
const WAIT_MS = 150;
const LEAST = 2;

interface Found {
  /** The words these are for: "" before any, and null once a search has failed, which holds nothing until the next answer. */
  q: string | null;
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
  /** Those are all that match. */
  whole: boolean;
  /** The names in those rows. */
  people: PeopleMap;
  failed: boolean;
  /** The rows drawn stand, and the next of them did not come. */
  stuck: boolean;
  /** The words have changed since what is drawn, or more is on its way. */
  loading: boolean;
  /** Whether the field takes the keyboard as it is drawn: once, when the key opened it, and not on coming back to it. */
  takeFocus: () => boolean;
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
  const [stuck, setStuck] = useState(false);
  const [again, setAgain] = useState(0);
  const on = chat !== null && open === chat;
  const words = on ? q.trim() : "";
  const asks = words.length >= LEAST;
  // What was asked last; an older answer that lands after it is dropped.
  const asked = useRef(0);
  const opened = useRef(false);
  const reset = useCallback(() => {
    asked.current += 1;
    setQ("");
    setFound(NONE);
    setFailed(false);
    setPaging(false);
    setStuck(false);
  }, []);
  useEffect(() => {
    setOpen(null);
    reset();
  }, [chat, reset]);
  useEffect(() => {
    const turn = (asked.current += 1);
    setPaging(false);
    setStuck(false);
    setFailed(false);
    if (!asks) return setFound(NONE);
    const timer = setTimeout(
      () =>
        void api.threads(chat!, { closed: true, q: words }).then(
          (page) => turn === asked.current && setFound({ q: words, rows: page.threads, next: page.next, people: page.people ?? {} }),
          // What the last words found is not what these would have.
          () => turn === asked.current && (setFound({ ...NONE, q: null }), setFailed(true)),
        ),
      WAIT_MS,
    );
    return () => clearTimeout(timer);
  }, [api, chat, words, asks, again]);
  const settled = found.q === words;
  const more = () => {
    if (!settled || paging || found.next === null) return;
    const turn = asked.current;
    setPaging(true);
    setStuck(false);
    void api.threads(chat!, { closed: true, q: words, next: found.next }).then(
      (page) => {
        if (turn !== asked.current) return;
        setFound((had) => ({ ...had, rows: join(had.rows, page.threads, (each) => each.thread), next: page.next, people: { ...had.people, ...page.people } }));
        setPaging(false);
      },
      () => turn === asked.current && (setPaging(false), setStuck(true)),
    );
  };
  return {
    on,
    q: on ? q : "",
    // The last answer stays while the next is asked, so the list doesn't blink between letters.
    rows: !asks || found.q === "" ? null : found.rows,
    whole: found.next === null,
    people: found.people,
    failed,
    stuck,
    loading: asks && !failed && (!settled || paging),
    takeFocus: () => {
      const was = opened.current;
      opened.current = false;
      return was;
    },
    toggle: () => {
      reset();
      opened.current = !on;
      setOpen(on ? null : chat);
    },
    type: setQ,
    // A scroll does not ask again for what just failed; Try again does.
    more: () => (stuck ? undefined : more()),
    retry: () => (stuck ? more() : setAgain((was) => was + 1)),
  };
}
