import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";

/**
 * One page, one # (Dev, 2026-12-24, on a page of five sections that each drew
 * their own: "this looks crazy"). Every `Loading` inside a group is known to
 * it, and only one draws the mark; the rest keep their place and stay quiet.
 * A screen reader still hears what each part waits for.
 *
 * It is the widest pane still waiting, so in a page of a list and what is open
 * beside it the mark sits in what is open; with no pane waiting, or two as
 * wide, the first. When that part has its answer the mark goes to the next.
 *
 * Put one round a page whose parts load on their own. Never round the whole
 * app: a page kept mounted under another would hold the mark where nobody sees it.
 * A group inside another is part of it (a bot's panel, alone in the side panel or
 * drawn in the folder's own page), so the page still has one mark.
 */
interface Wait {
  id: string;
  /** How wide a waiting pane is; 0 for a line, and for a pane not laid out yet; below 0 gives way to every other wait. */
  width: number;
}

interface Waits {
  drawing: string | null;
  join: (id: string, width: number) => () => void;
  measure: (id: string, width: number) => void;
}

const Group = createContext<Waits | null>(null);

export function LoadingGroup({ children }: { children: ReactNode }) {
  return useContext(Group) === null ? <OwnGroup>{children}</OwnGroup> : children;
}

function OwnGroup({ children }: { children: ReactNode }) {
  const [waits, setWaits] = useState<readonly Wait[]>([]);
  const join = useCallback((id: string, width: number) => {
    setWaits((was) => [...was, { id, width }]);
    return () => setWaits((was) => was.filter((each) => each.id !== id));
  }, []);
  const measure = useCallback((id: string, width: number) => {
    setWaits((was) => (was.some((each) => each.id === id && each.width !== width) ? was.map((each) => (each.id === id ? { id, width } : each)) : was));
  }, []);
  const drawing = waits.reduce<Wait | null>((best, each) => (best === null || each.width > best.width ? each : best), null)?.id ?? null;
  return <Group.Provider value={{ drawing, join, measure }}>{children}</Group.Provider>;
}

/** Whether this wait is the one that draws the mark (always, outside a group), and where a pane says how wide it is. */
export function useDrawsMark(): { draws: boolean; onWidth: (width: number) => void } {
  const group = useContext(Group);
  const id = useId();
  const join = group?.join;
  const measure = group?.measure;
  // Kept here as well: a layout can be reported before the effect that joins has run, and it is reported once.
  const width = useRef(0);
  useEffect(() => join?.(id, width.current), [join, id]);
  const onWidth = useCallback(
    (next: number) => {
      width.current = next;
      measure?.(id, next);
    },
    [measure, id],
  );
  return { draws: group === null || group.drawing === id, onWidth };
}
