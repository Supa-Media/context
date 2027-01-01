/**
 * Which workspaces have not had their first notes' texts looked for (`fillTexts.ts`): a layout laid in one already on
 * its object put them in the bucket alone, until the fix of 2027-01-01. Every workspace is looked at once.
 *
 * TEMPORARY: both files out once production's census says `firstTextsLeft: 0`.
 */

import type { Doc } from "../../../_generated/dataModel";

/** A run's last word once its workspace's texts were looked at. */
export const TEXTS_DONE = "done_texts";

/** One hosted on somebody's computer has its notes there, and storage nobody may open while it does. */
export const missedFirstTexts = (workspace: Doc<"workspaces"> | null, record: Doc<"workspaceObjectHomes"> | null): boolean =>
  workspace !== null && workspace.localServerHash === undefined && record !== null && record.home === "object" && record.moveNote !== TEXTS_DONE;
