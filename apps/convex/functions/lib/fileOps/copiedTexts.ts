/**
 * What copied notes are stored with. The gateway's `apps/copyHooks.js` asks each app, so a copied project gets an ID of
 * its own (`docs/decisions/app-and-console/project-ids.md`); `copyPath` hands it the notes in batches before it writes
 * them. The barrier attaches it (`filesFns/attachCopiedTexts.ts`); a store without one copies every text as it is.
 */

import type { FileStore } from "./store";

export { COPY_BATCH } from "../../../../mcp/src/apps/copyHooks.js";

/** The texts for copies at `path` of notes holding `content`, in order. */
export type CopiedTexts = (notes: { path: string; content: string }[]) => Promise<string[]>;

export function copiedTextsOf(store: FileStore): CopiedTexts | null {
  return (store as { copiedTexts?: CopiedTexts }).copiedTexts ?? null;
}
