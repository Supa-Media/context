/**
 * A bot's comment settled with no reply (SUPA-325, 2026-12-24): `orient { for, check: true, work: true, block: { id,
 * version, done: true } }`. A comment that asks nothing has no answer to close it, so it stayed unread and came back on
 * every run: two bots were each woken again for five they had already settled.
 *
 * The comment is found in this check-in by the task's id and version, so a newer line in its thread makes it stale. The
 * object settles only the bot's own item, and never a person's comment: that one is settled by a reply
 * (`workspaceStore/serveComments.js`). The comment itself stays in the note as it was.
 */

import { toolError } from "../tools/results.js";
import { ownComment, workList } from "./workList.js";

export async function settleComment(store, bot, answer, { id, version }, { work, reviews, managed, keep = {}, now = Date.now() }) {
  const found = typeof id === "string" && typeof version === "string" && Array.isArray(answer?.items) ? await ownComment(bot, answer.items, id, version) : null;
  if (found === null) return toolError("Stale: no comment to you in your work list has that id and version. Run overview again.");
  const settled = (await store.objectComments?.settle?.({ bot }, found.note, found.thread, found.at)) ?? null;
  let after = null;
  try {
    // `keep`: this call's caller reads only whether it worked, so no handover notice is used up here (SUPA-380).
    after = settled === null ? null : await store.objectBots.check(bot, { work, ...keep });
  } catch {
    after = null;
  }
  if (after === null) return toolError("The comment wasn't settled; try again.");
  return workList(bot, after, { reviews, managed, settled: Number(settled.answered) > 0, now });
}
