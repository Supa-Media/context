/**
 * The rows for new notes whose words are only on this device (SUPA-391): each
 * is listed in its folder, marked "Not saved", or "Saving…" while its first
 * save is out. A note being written, here or in another tab, is not marked.
 */
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import type { OfflineNotes } from "../../../offline/offlineNotes/contract";
import { PERSIST_DEBOUNCE_MS } from "../../../offline/offlineNotes/contract";
import type { EditorState } from "../editor";
import { joinPath, parentPath } from "../paths";
import type { SyncMark } from "../pendingMarks";
import type { FolderListing, OpenNote } from "../types";
import { untitledName } from "../untitled";
import { keptNames } from "./keptNew";
import { heldElsewhere } from "./newNoteLocks";
import type { UnsentCreates } from "./unsentNotes";

export type KeptRows = ReadonlyMap<string, SyncMark>;
const NONE: KeptRows = new Map();

const sameRows = (a: KeptRows, b: KeptRows) => a.size === b.size && [...a].every(([path, mark]) => b.get(path) === mark);

export function useKeptNewNotes(deps: {
  offlineRef: MutableRefObject<OfflineNotes>;
  ready: boolean;
  editor: EditorState;
  editorRef: MutableRefObject<EditorState>;
  unsentCreates: MutableRefObject<UnsentCreates>;
  listingsRef: MutableRefObject<Readonly<Record<string, FolderListing | undefined>>>;
  readNote: (args: { workspaceId: never; path: string }) => Promise<OpenNote>;
  workspaceId: string | null;
}): KeptRows {
  const { offlineRef, ready, editor, editorRef, unsentCreates, listingsRef, readNote, workspaceId } = deps;
  const [rows, setRows] = useState<KeptRows>(NONE);
  /** Paths already asked of storage this session. */
  const asked = useRef(new Set<string>());
  const run = useRef(0);

  /*
    A first save can get through as the tab closes, leaving the device's copy
    behind. So a note left by an earlier tab is asked for once: stored as kept,
    the copy goes; somebody else's note under that name, ours moves to the next
    name. An earlier save of these same words is left for the open to offer.
  */
  const reconcile = useCallback(
    async (path: string, text: string) => {
      const key = `${workspaceId}/${path}`;
      if (asked.current.has(key) || offlineRef.current.reachability === "offline") return false;
      asked.current.add(key);
      const stored = await readNote({ workspaceId: workspaceId as never, path }).catch(() => null);
      if (stored === null || stored.encrypted === true) return false;
      if (stored.text === text) {
        offlineRef.current.forgetDraft(path);
        return true;
      }
      if (text.startsWith(stored.text.trimEnd())) return false;
      const folder = parentPath(path);
      const taken = await keptNames(offlineRef.current, workspaceId!, folder);
      const next = joinPath(folder, untitledName(listingsRef.current, folder, "note", new Date(), taken));
      offlineRef.current.rememberDraft({ path: next, text, baseEtag: null, savedAt: Date.now() });
      offlineRef.current.forgetDraft(path);
      return true;
    },
    [readNote, workspaceId],
  );

  const reread = useCallback(async () => {
    const mine = ++run.current;
    if (workspaceId === null) return setRows(NONE);
    const [drafts, held] = await Promise.all([offlineRef.current.keptNewNotes(), heldElsewhere(workspaceId)]);
    const next = new Map<string, SyncMark>();
    for (const { path, text } of drafts) {
      if (held.has(path)) continue;
      const unsent = unsentCreates.current.get(path);
      const open = editorRef.current.path === path;
      if (offlineRef.current.pendingCreate(path) !== undefined) continue;
      if (unsent?.sending === true || (open && editorRef.current.status === "saving")) next.set(path, "saving");
      else if (open && editorRef.current.onDevice !== true && unsent !== undefined) continue;
      else if (!open && unsent === undefined && (await reconcile(path, text))) continue;
      else next.set(path, "unsaved");
    }
    if (mine === run.current) setRows((now) => (sameRows(now, next) ? now : next));
  }, [reconcile, workspaceId]);

  // Again after the draft's own debounce, which is when a change just made reaches the device.
  useEffect(() => {
    if (!ready) return;
    void reread().catch(() => {});
    const later = setTimeout(() => void reread().catch(() => {}), PERSIST_DEBOUNCE_MS + 100);
    return () => clearTimeout(later);
  }, [ready, reread, editor.path, editor.status, editor.onDevice]);

  // Another tab's typing and saving.
  useEffect(() => {
    const target = globalThis as { addEventListener?: (type: string, run: () => void) => void; removeEventListener?: (type: string, run: () => void) => void };
    if (!ready || target.addEventListener === undefined) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const changed = () => {
      timer ??= setTimeout(() => {
        timer = null;
        void reread().catch(() => {});
      }, PERSIST_DEBOUNCE_MS);
    };
    target.addEventListener("storage", changed);
    return () => {
      if (timer !== null) clearTimeout(timer);
      target.removeEventListener?.("storage", changed);
    };
  }, [ready, reread]);

  return rows;
}
