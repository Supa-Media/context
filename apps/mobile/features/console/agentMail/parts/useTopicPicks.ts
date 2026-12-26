/** The open topics of one chat picked to be marked done together. Leaving the chat, or a topic leaving the list, drops its pick. */

import { useMemo, useState } from "react";
import type { ThreadRow } from "../data/types";

export interface TopicPicks {
  /** The picked ones still in the list. */
  picked: ReadonlySet<string>;
  pick(thread: string): void;
  /** Every one of these, or none where all of them already are. */
  all(threads: readonly string[]): void;
  clear(): void;
}

const NONE: ReadonlySet<string> = new Set();

export function useTopicPicks(chat: string | null, open: readonly ThreadRow[] | null | undefined): TopicPicks {
  const [marked, setMarked] = useState<{ chat: string | null; threads: ReadonlySet<string> }>({ chat, threads: NONE });
  const mine = marked.chat === chat ? marked.threads : NONE;
  const picked = useMemo(() => (mine.size === 0 || open == null ? NONE : new Set(open.map((each) => each.thread).filter((thread) => mine.has(thread)))), [mine, open]);
  return {
    picked,
    pick: (thread) => {
      const next = new Set(mine);
      if (!next.delete(thread)) next.add(thread);
      setMarked({ chat, threads: next });
    },
    all: (threads) => setMarked({ chat, threads: threads.every((each) => mine.has(each)) ? NONE : new Set(threads) }),
    clear: () => setMarked({ chat, threads: NONE }),
  };
}
