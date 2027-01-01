/**
 * The keys of the notes Context writes into a workspace on its own, before anybody files anything: the root
 * `activity.md` log and Tex's notes under `tex/`. The starting layout does not count these as somebody's context
 * (`./detect.ts` `hasExistingContext`), so a new account's folders are laid out although Tex and the activity log got
 * there first. Asked of the workspace's object, which holds the only list of its notes.
 */

import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import type { ConsoleIdLayoutHooks } from "../noteIds/consoleLayer";
import { objectFileKeys } from "../nodes/objectFacts";

const ACTIVITY = "activity.md";

export async function productNoteKeys(ctx: ActionCtx, workspaceId: Id<"workspaces">, lookup: ConsoleIdLayoutHooks["lookupRead"]): Promise<Set<string>> {
  const [tex, log] = await Promise.all([objectFileKeys(ctx, workspaceId, ["tex"]), lookup([ACTIVITY])]);
  const keys = new Set([...tex.values()].filter((key): key is string => key !== null));
  const activity = log.notes[ACTIVITY] as { key?: unknown } | undefined;
  // The log's own name too, for a copy of it kept under its path.
  if (typeof activity?.key === "string") for (const key of [activity.key, ACTIVITY]) keys.add(key);
  return keys;
}
