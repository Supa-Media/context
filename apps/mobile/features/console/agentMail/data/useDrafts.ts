/** What is typed and not sent, kept by the box it is in while the page is open. */

import { useState } from "react";
import { NO_DRAFT, type Draft } from "../parts/Composer";

export function useDrafts() {
  const [drafts, setDrafts] = useState<Readonly<Record<string, Draft>>>({});
  return {
    draftOf: (key: string) => drafts[key] ?? NO_DRAFT,
    setDraft: (key: string, draft: Draft) => setDrafts((was) => ({ ...was, [key]: draft })),
  };
}
