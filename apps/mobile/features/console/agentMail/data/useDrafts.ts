/** What is typed and not sent, kept by the box it is in while the page is open — and, where the page keeps its state in memory across visits (`PageReturn`), read back and kept there too (SUPA-527). */

import { useEffect, useState } from "react";
import type { PageReturn } from "../../pageReturnMemory";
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

export function useDrafts(keep: Pick<PageReturn, "drafts" | "keepDrafts"> | null = null) {
  const [drafts, setDrafts] = useState<Readonly<Record<string, Draft>>>(() => keep?.drafts() ?? {});
  // What is kept follows what is typed; an empty box is not kept, and a sent one drops out of the memory.
  useEffect(() => {
    keep?.keepDrafts(written(drafts));
  }, [keep, drafts]);
  return {
    draftOf: (key: string) => drafts[key] ?? NO_DRAFT,
    setDraft: (key: string, draft: Draft) => setDrafts((was) => ({ ...was, [key]: draft })),
  };
}
