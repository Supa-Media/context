/**
 * The rows for new notes whose words are only on this device (SUPA-391): each
 * is listed in its folder, marked "Not saved", or "Saving…" while its first
 * save is out. A note being written, here or in another tab, is not marked.
 *
 * It also holds the names those words have, so a new note can take another name
 * on the press, without waiting for device storage.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import type { OfflineNotes } from "../../../offline/offlineNotes/contract";
import { PERSIST_DEBOUNCE_MS } from "../../../offline/offlineNotes/contract";
import type { EditorState } from "../editor";
import { baseName, joinPath, parentPath } from "../paths";
import type { SyncMark } from "../pendingMarks";
import type { FolderListing, OpenNote } from "../types";
import { untitledName } from "../untitled";
import { heldElsewhere, onNewNoteHeld } from "./newNoteLocks";
import type { UnsentCreates } from "./unsentNotes";

export type KeptRows = ReadonlyMap<string, SyncMark>;

export interface KeptNewNotes {
  rows: KeptRows;
  /** The names in `folder` that kept words have, or `null` before device storage has been read once. */
  names: (folder: string) => string[] | null;
  /** The same, read now. Answers with what was last known when the read fails: a new note still opens. */
  readNames: (folder: string) => Promise<string[]>;
  /**
   * A name whose kept new-note draft was moved to another name by the boot reconcile, taken once:
   * opening the old name follows the words instead of showing another note as Saved over them.
   */
  takeMoved: (path: string) => string | null;
  /** Read the rows again: words left this device with no note open for it to show in. */
  again: () => void;
}

/** What storage holds under a kept note's path: nothing of ours, part of our words, or all there is to do is done. */
type Verdict = "unsaved" | "differs" | "settled";
const NONE: KeptRows = new Map();

const sameRows = (a: KeptRows, b: KeptRows) => a.size === b.size && [...a].every(([path, mark]) => b.get(path) === mark);

export function useKeptNewNotes(deps: {
  offlineRef: MutableRefObject<OfflineNotes>;
  ready: boolean;
  editor: EditorState;
  editorRef: MutableRefObject<EditorState>;
  unsentCreates: MutableRefObject<UnsentCreates>;
  listingsRef: MutableRefObject<Readonly<Record<string, FolderListing | undefined>>>;
  /** The note the console is opening or showing; its kept draft stays there for the open to restore. */
  selectedPathRef: MutableRefObject<string | null>;
  readNote: (args: { workspaceId: never; path: string }) => Promise<OpenNote>;
  workspaceId: string | null;
}): KeptNewNotes {
  const { offlineRef, ready, editor, editorRef, unsentCreates, listingsRef, readNote, selectedPathRef, workspaceId } = deps;
  const [rows, setRows] = useState<KeptRows>(NONE);
  const rowsRef = useRef<KeptRows>(NONE);
  rowsRef.current = rows;
  const taken = useRef<{ workspaceId: string; paths: Set<string>; read: number } | null>(null);
  const reads = useRef(0);
  /** What storage answered for a path, asked once a session. */
  const asked = useRef(new Map<string, Promise<Verdict>>());
  const run = useRef(0);
  /** Paths storage answered with a note, listed or not: no kept copy is moved onto one. */
  const occupied = useRef(new Set<string>());
  /** A copy moved to another name, so the rows are read again: this tab gets no storage event for its own write. */
  const moved = useRef(false);
  /** Old name → the name a kept draft was moved to on boot, until the old name is opened once. Keyed by workspace, because the browser stays mounted across context switches. */
  const movedTo = useRef(new Map<string, string>());
  const movedKey = (path: string) => `${workspaceId ?? ""}\u0000${path}`;

  const readKept = useCallback(async () => {
    const read = ++reads.current;
    if (workspaceId === null) return { drafts: [], held: new Set<string>() };
    const device = offlineRef.current;
    const [drafts, paths, held] = await Promise.all([device.keptNewNotes(), device.draftPaths(), heldElsewhere(workspaceId)]);
    // A slower, older read never replaces a newer one.
    if (taken.current?.workspaceId !== workspaceId || taken.current.read < read) {
      taken.current = { workspaceId, paths: new Set([...paths, ...held]), read };
    }
    return { drafts, held };
  }, [workspaceId]);

  const names = useCallback(
    (folder: string) => {
      const known = taken.current;
      if (known === null || known.workspaceId !== workspaceId) return null;
      return [...known.paths].filter((path) => parentPath(path) === folder).map(baseName);
    },
    [workspaceId],
  );
  const readNames = useCallback(
    async (folder: string) => {
      await readKept().catch(() => {});
      return names(folder) ?? [];
    },
    [names, readKept],
  );

  /*
    A first save can get through as the tab closes, leaving the device's copy
    behind. So a note left by an earlier tab is asked for once: stored as kept,
    the copy goes; somebody else's note under that name, ours moves to the next
    name. Only part of our words stored is an earlier save of this note: it needs
    the person's choice, which opening it offers.
  */
  const reconcile = useCallback(
    (path: string, text: string): Promise<Verdict> => {
      const key = `${workspaceId}/${path}`;
      const before = asked.current.get(key);
      if (before !== undefined) return before;
      if (offlineRef.current.reachability === "offline") return Promise.resolve<Verdict>("unsaved");
      // The workspace asked about, however long storage takes to answer.
      const device = offlineRef.current;
      const ask = async (): Promise<Verdict> => {
        const stored = await readNote({ workspaceId: workspaceId as never, path }).catch(() => null);
        if (stored !== null) occupied.current.add(path);
        if (stored === null || stored.encrypted === true) return "unsaved";
        if (stored.text === text) {
          device.forgetDraft(path);
          return "settled";
        }
        if (text.startsWith(stored.text.trimEnd())) return "differs";
        // The note on screen (or on its way there) keeps its words: a reload of a Conflict
        // must show the conflict again, never another note marked Saved over them.
        if (selectedPathRef.current === path || editorRef.current.path === path) return "differs";
        const folder = parentPath(path);
        const others = [...(await readNames(folder)), ...[...occupied.current].filter((at) => parentPath(at) === folder).map(baseName)];
        const next = joinPath(folder, untitledName(listingsRef.current, folder, "note", new Date(), others));
        // On the device before the old copy goes; if it can't be written, the old one stays.
        try {
          await device.storeDraft({ path: next, text, baseEtag: null, savedAt: Date.now() });
        } catch {
          // Asked again at the next read, which may find another name.
          asked.current.delete(key);
          return "unsaved";
        }
        taken.current?.paths.add(next);
        movedTo.current.set(movedKey(path), next);
        device.forgetDraft(path);
        // An answer about that name was about another copy, so it is asked again.
        asked.current.delete(`${workspaceId}/${next}`);
        moved.current = true;
        return "settled";
      };
      const answer = ask();
      asked.current.set(key, answer);
      return answer;
    },
    [readNames, readNote, selectedPathRef, workspaceId],
  );

  const reread = useCallback(async function again(): Promise<void> {
    const mine = ++run.current;
    if (workspaceId === null) return setRows(NONE);
    const { drafts, held } = await readKept();
    const next = new Map<string, SyncMark>();
    for (const { path, text } of drafts) {
      if (held.has(path)) continue;
      const unsent = unsentCreates.current.get(path);
      const open = editorRef.current.path === path;
      const onDevice = open && editorRef.current.onDevice === true;
      if (offlineRef.current.pendingCreate(path) !== undefined) continue;
      if (unsent?.sending === true || (open && editorRef.current.status === "saving")) next.set(path, "saving");
      else if (open && !onDevice && unsent !== undefined) continue;
      else if (onDevice || unsent !== undefined) next.set(path, "unsaved");
      else {
        // An open note is never moved from under the editor: only what is already known is shown.
        const verdict = open ? await asked.current.get(`${workspaceId}/${path}`) : await reconcile(path, text);
        if (verdict === "differs") next.set(path, "conflict");
        else if (verdict === "unsaved") next.set(path, "unsaved");
        else if (verdict === undefined && rowsRef.current.get(path) === "conflict") next.set(path, "conflict");
      }
    }
    if (mine !== run.current) return;
    setRows((now) => (sameRows(now, next) ? now : next));
    if (!moved.current) return;
    moved.current = false;
    await again();
  }, [readKept, reconcile, workspaceId]);

  const again = useCallback(() => void reread().catch(() => {}), [reread]);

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
      // The names at once, so the next new note sees them; the rows after the debounce.
      void readKept().catch(() => {});
      timer ??= setTimeout(() => {
        timer = null;
        void reread().catch(() => {});
      }, PERSIST_DEBOUNCE_MS);
    };
    target.addEventListener("storage", changed);
    const unheard = onNewNoteHeld(() => void readKept().catch(() => {}));
    return () => {
      unheard();
      if (timer !== null) clearTimeout(timer);
      target.removeEventListener?.("storage", changed);
    };
  }, [ready, readKept, reread]);

  const takeMoved = useCallback((path: string) => {
    const key = `${workspaceId ?? ""}\u0000${path}`;
    const to = movedTo.current.get(key) ?? null;
    if (to !== null) movedTo.current.delete(key);
    return to;
  }, [workspaceId]);

  return useMemo(() => ({ rows, names, readNames, again, takeMoved }), [rows, names, readNames, again, takeMoved]);
}
