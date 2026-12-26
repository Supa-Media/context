import type { Dispatch, MutableRefObject } from "react";
import { keepable } from "../../../offline/keptNew";
import { KEPT_LINE } from "../editor";
import { noteReaderHandoff } from "../noteReaderHandoff";
import { parentPath } from "../paths";
import { keptNames, registerKept } from "./keptNew";
import type { BrowserStateValues } from "./useBrowserState";
import type { OfflineQueueValues } from "./useOfflineQueue";

export type OpenKeptDeps =
  & Pick<BrowserStateValues, "unsentCreates">
  & Pick<OfflineQueueValues, "listingsRef" | "offlineRef">
  & { canEditRef: MutableRefObject<boolean | undefined>; dispatch: Dispatch<Parameters<BrowserStateValues["dispatch"]>[0]>; workspaceId: string | null | undefined };

/**
 * A new note no save was confirmed for, opened from the words this device holds
 * (SUPA-391). Answers whether it did. A note stored once has a draft with a
 * version, and stays "not found" when it is gone.
 */
export async function openKept(deps: OpenKeptDeps, path: string, current: () => boolean): Promise<boolean> {
  const { canEditRef, offlineRef, unsentCreates, listingsRef, dispatch, workspaceId } = deps;
  if (!canEditRef.current) return false;
  const draft = await offlineRef.current.savedDraft(path);
  if (draft !== null && draft.baseEtag !== null) return false;
  const unsent = unsentCreates.current.get(path);
  const text = draft?.text ?? unsent?.sent;
  if (text === undefined || !keepable(path, text)) return false;
  const taken = unsent === undefined ? await keptNames(offlineRef.current, workspaceId!, parentPath(path)) : [];
  if (!current()) return true;
  if (unsent === undefined) registerKept(path, taken, { unsentCreates, listingsRef });
  noteReaderHandoff().dismiss();
  const visibility = listingsRef.current[parentPath(path)]?.folderDefault ?? "private";
  dispatch({
    type: "opened",
    note: { path, text: "", etag: "", visibility, inherited: visibility, exception: false, readOnly: false },
    unsent: true,
    restored: {
      text,
      status: "error",
      onDevice: true,
      message: KEPT_LINE,
      ...(unsentCreates.current.get(path)?.sending === true ? { sending: true as const } : {}),
    },
  });
  return true;
}
