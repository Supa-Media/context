import { clearDraft, getDraft, putDraft } from "./cache";
import type { KeyValueStore } from "./memory";

/** A queued new note took another name: typing kept for it, never saved anywhere, goes with it. */
export async function moveNewDraft(
  store: KeyValueStore,
  workspaceId: string,
  from: string,
  to: string,
  mine: () => boolean,
): Promise<void> {
  const draft = await getDraft(store, workspaceId, from);
  // One typed on a stored version belongs to the note that has the old name.
  if (draft === null || draft.baseEtag || !mine()) return;
  await putDraft(store, workspaceId, { ...draft, path: to });
  await clearDraft(store, workspaceId, from);
}
