/** What is typed and not sent, kept by the box it is in while the page is open — and, where the page keeps its state in memory across visits (`PageReturn`), read back and kept there too (SUPA-527). */

import { useEffect, useRef, useState } from "react";
import type { PageReturn } from "../../../pageReturnMemory";
import { NO_DRAFT, type Draft } from "./compose";

/** Whether a box holds nothing worth keeping across visits. */
const blank = (draft: Draft): boolean =>
  draft.words === "" &&
  draft.subject === "" &&
  (draft.quotes?.length ?? 0) === 0 &&
  (draft.files?.length ?? 0) === 0 &&
  (draft.to?.length ?? 0) === 0 &&
  (draft.why ?? "") === "";

const written = (drafts: Readonly<Record<string, Draft>>): Record<string, Draft> =>
  Object.fromEntries(Object.entries(drafts).filter(([, draft]) => !blank(draft)));

type Keep = Pick<PageReturn, "drafts" | "keepDrafts">;
type Drafts = Readonly<Record<string, Draft>>;

/** The pages on screen now, by the memory they keep to: a send that outlives its page empties the box there too. */
const shown = new Map<(change: (was: Drafts) => Drafts) => void, Keep | null>();

/**
 * A box changed by a page that has closed: its message went after the reader left Mail, which waits for its files. Left
 * in the memory, the sent words would come back as a draft to send again. Words typed since are somebody's, and stay.
 */
function changeAfterClosing(keep: Keep | null, key: string, was: Draft | undefined, draft: Draft): void {
  if (keep === null) return;
  const change = (drafts: Drafts): Drafts => (drafts[key] === was ? { ...drafts, [key]: draft } : drafts);
  keep.keepDrafts(written(change(keep.drafts() ?? {})));
  for (const [set, held] of [...shown]) if (held === keep) set(change);
}

export function useDrafts(keep: Keep | null = null) {
  const [drafts, setDrafts] = useState<Drafts>(() => keep?.drafts() ?? {});
  // The page mounts before the reader is known, and Agent Mail is rebuilt on every open, so `keep` can arrive
  // after the state above was made: read what was kept as soon as it does, keeping anything typed in the meantime.
  const heard = useRef(keep);
  if (heard.current !== keep) {
    const was = heard.current;
    heard.current = keep;
    if (keep !== null) {
      const stored = keep.drafts() ?? {};
      setDrafts((mine) => (was === null ? { ...stored, ...mine } : stored));
    }
  }
  // What is kept follows what is typed; an empty box is not kept, and a sent one drops out of the memory. Never write
  // before the handle is here: that would erase what was kept with an empty box.
  useEffect(() => {
    if (keep !== null) keep.keepDrafts(written(drafts));
  }, [keep, drafts]);
  const latest = useRef(drafts);
  latest.current = drafts;
  const closed = useRef(false);
  useEffect(() => {
    closed.current = false;
    shown.set(setDrafts, keep);
    return () => {
      closed.current = true;
      shown.delete(setDrafts);
    };
  }, [keep]);
  return {
    draftOf: (key: string) => drafts[key] ?? NO_DRAFT,
    setDraft: (key: string, draft: Draft) => {
      if (!closed.current) return setDrafts((was) => ({ ...was, [key]: draft }));
      const was = latest.current[key];
      latest.current = { ...latest.current, [key]: draft };
      changeAfterClosing(keep, key, was, draft);
    },
  };
}
