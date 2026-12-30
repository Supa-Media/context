/**
 * Words whose save failed after their note was left.
 *
 * The person has gone on to something else, so the app keeps the words and saves them again by itself, and says nothing
 * (Dev2, 2026-12-30). Only when that is not working does a line ask for them, and it stays until the words are saved or
 * their note is opened, where the draft is put back (`draftFor`): as unsaved typing, or beside the newer version if the
 * note has moved on. A retry is always checked against a version, so it never writes over somebody else's words.
 *
 * The words are the note's draft on this device, marked `unsent`, so they are found again after a reload.
 */
/* eslint-disable react-hooks/exhaustive-deps -- As in `useSaving.ts`: what it reports is refs that arrive through
   `deps`, so the rule can't see they are stable. */
import { useCallback, useEffect, useRef, useState } from "react";
import { classifyWriteFailure } from "../../../offline/sync";
import type { OfflineNotes } from "../../../offline/offlineNotes/contract";
import type { FileError } from "../types";
import type { BrowserStateValues } from "./useBrowserState";
import type { FileActionsValues } from "./useFileActions";
import type { NoteReadsValues } from "./useNoteReads";
import type { OfflineQueueValues } from "./useOfflineQueue";

/** Waits before each try. Past the third the line is up, and the last wait repeats. */
export const RETRY_WAITS_MS = [2_000, 10_000, 30_000, 120_000, 600_000] as const;
/** How many quiet tries there are before the person is told. */
export const QUIET_TRIES = 3;

export interface FailedSave {
  /** The workspace the words belong to, and its copies on this device, whichever is open when the save fails. */
  workspaceId: string;
  device: Pick<OfflineNotes, "keepUnsent">;
  path: string;
  text: string;
  /** The version the words were typed on; `null` for a new note's first save. */
  baseEtag: string | null;
  /** `null` when nothing answered. */
  error: FileError | null;
  /**
   * The note's text when the words were typed, where the note has since been renamed and its version may have moved with
   * it: a retry reads the note first and goes ahead only if this is still what it says.
   */
  over?: readonly string[];
}

interface Kept extends FailedSave {
  tries: number;
  /** Retrying can't fix it: the note moved on, or the save was refused for good. */
  stuck: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

type UnsavedWordsDeps =
  & Pick<FileActionsValues, "workspaceId">
  & Pick<BrowserStateValues, "editor" | "editorRef" | "notFound" | "opening" | "renamed">
  & Pick<NoteReadsValues, "readRaw">
  & Pick<OfflineQueueValues, "offline" | "offlineRef">;

const NONE: readonly string[] = [];

export function useUnsavedWords(deps: UnsavedWordsDeps) {
  const { editor, editorRef, notFound, offline, offlineRef, opening, readRaw, renamed, workspaceId } = deps;
  const [unsavedPaths, setUnsavedPaths] = useState<readonly string[]>(NONE);
  const kept = useRef(new Map<string, Kept>());
  const openWorkspace = useRef(workspaceId);
  openWorkspace.current = workspaceId;
  const openingRef = useRef(opening);
  openingRef.current = opening;
  /** `performSave`, set by `useSaving`, which is declared after this part. */
  const saveAgainRef = useRef<(path: string, text: string, baseEtag: string | null) => void>(() => {});

  /**
   * Whether the person has left this note, including while the next one is still loading behind it. Renamed on screen, it
   * is still theirs: the editor holds its words, and saves them under the new name.
   */
  const wentOn = useCallback((path: string) => {
    const { path: open, earlierPaths } = editorRef.current;
    if (earlierPaths?.includes(path)) return false;
    return open !== path || (openingRef.current !== null && openingRef.current !== path);
  }, []);

  const draw = useCallback(() => {
    const next = [...kept.current.values()].filter((one) => one.stuck || one.tries > QUIET_TRIES).map((one) => one.path);
    setUnsavedPaths((now) => (now.length === next.length && now.every((path, index) => path === next[index]) ? now : next));
  }, []);

  /** Nothing is left to do for this note here. Its draft is whoever's took over. */
  const release = useCallback((path: string) => {
    const one = kept.current.get(path);
    if (one === undefined) return;
    if (one.timer !== null) clearTimeout(one.timer);
    kept.current.delete(path);
    draw();
  }, [draw]);

  /** A save landed. Words kept since, newer than what it carried, are still waiting. */
  const wordsSaved = useCallback((from: string, path: string, text: string) => {
    if (from === openWorkspace.current && kept.current.get(path)?.text === text) release(path);
  }, [release]);

  const attempt = useCallback(async (path: string) => {
    const one = kept.current.get(path);
    if (one === undefined || one.stuck) return;
    // The editor holds the words now, and saves them itself.
    if (!wentOn(path)) return release(path);
    const device = offlineRef.current;
    // Asked again when the connection is back.
    if (device.reachability === "offline") return;
    if (one.over !== undefined) {
      const now = await readRaw(path);
      if (kept.current.get(path) !== one || !wentOn(path)) return;
      if (now === null) return void keepWords({ ...one, error: null });
      if (now.text === one.text) {
        device.forgetDraft(path);
        return release(path);
      }
      if (!one.over.includes(now.text)) return void keepWords({ ...one, error: { code: "CONFLICT", message: "", currentEtag: now.etag } });
      kept.current.set(path, { ...one, baseEtag: now.etag, over: undefined });
      return saveAgainRef.current(path, one.text, now.etag);
    }
    // The queue has this note under another name, or as a create of its own: the words go with it.
    if (device.serverPathOf(path) !== path || device.pendingFor(path) !== undefined) {
      device.queueSave({ path, text: one.text, baseEtag: one.baseEtag });
      device.forgetDraft(path);
      device.drain();
      return release(path);
    }
    saveAgainRef.current(path, one.text, one.baseEtag);
  }, [readRaw, release, wentOn]);
  const attemptRef = useRef(attempt);
  attemptRef.current = attempt;

  const schedule = useCallback((one: Kept) => {
    const wait = RETRY_WAITS_MS[Math.min(one.tries, RETRY_WAITS_MS.length) - 1]!;
    if (!one.stuck) one.timer = setTimeout(() => void attemptRef.current(one.path), wait);
  }, []);

  /** A save of a note that is not on screen failed: keep its words, and save them again. Answers once they are on the device. */
  const keepWords = useCallback(async (failed: FailedSave): Promise<void> => {
    const { path, error, device } = failed;
    if (failed.workspaceId !== openWorkspace.current) {
      // Another workspace is open now: they wait on the device, and are tried when theirs is open again.
      await device.keepUnsent({ path, text: failed.text, baseEtag: failed.baseEtag, savedAt: Date.now() });
      return;
    }
    const before = kept.current.get(path);
    if (before?.timer != null) clearTimeout(before.timer);
    const outcome = error === null ? "failed" : classifyWriteFailure(error).kind;
    const one: Kept = {
      ...failed,
      tries: (before?.text === failed.text ? before.tries : 0) + 1,
      // A note just renamed can be missing for a moment under its new name.
      stuck: outcome === "conflict" || (outcome === "rejected" && !(failed.over !== undefined && error?.code === "FILE_NOT_FOUND")),
      timer: null,
    };
    kept.current.set(path, one);
    schedule(one);
    draw();
    one.text = (await device.keepUnsent({ path, text: one.text, baseEtag: one.baseEtag, savedAt: Date.now() })) ?? one.text;
  }, [draw, schedule]);

  // Kept by an earlier visit: tried again as soon as this workspace is open.
  useEffect(() => {
    if (!offline.ready || workspaceId === null) return;
    let gone = false;
    void offlineRef.current.unsentDrafts().then((drafts) => {
      if (gone) return;
      for (const { path, text, baseEtag } of drafts) {
        if (kept.current.has(path) || editorRef.current.path === path) continue;
        const one: Kept = { workspaceId, device: offlineRef.current, path, text, baseEtag, error: null, tries: 1, stuck: false, timer: null };
        kept.current.set(path, one);
        schedule(one);
      }
      draw();
    }).catch(() => {});
    return () => {
      gone = true;
    };
  }, [draw, offline.ready, schedule, workspaceId]);

  // They belong to the workspace they were typed in, whose device copies hold them until it is open again.
  useEffect(() => () => {
    for (const one of kept.current.values()) if (one.timer !== null) clearTimeout(one.timer);
    kept.current.clear();
    setUnsavedPaths(NONE);
  }, [workspaceId]);

  // Back online: everything that can be tried is tried now.
  const online = offline.reachability !== "offline";
  useEffect(() => {
    if (!online) return;
    for (const one of [...kept.current.values()]) {
      if (one.timer !== null) clearTimeout(one.timer);
      void attemptRef.current(one.path);
    }
  }, [online]);

  // Opened, or never left after all, the note shows the words and says for itself what is wrong. One that is not there has nothing to open.
  const settled = opening === null ? editor.path : null;
  useEffect(() => {
    if (settled !== null) release(settled);
    if (notFound !== null) release(notFound);
  }, [notFound, release, settled]);

  // Renamed while its words wait: they go with it.
  useEffect(() => {
    const one = renamed === null ? undefined : kept.current.get(renamed.from);
    if (one === undefined) return;
    const device = offlineRef.current;
    release(one.path);
    device.forgetDraft(one.path);
    void keepWords({ ...one, path: renamed!.to, device });
  }, [renamed]);

  /** `path`, a note or a folder, went to the trash: nothing more is written there. The words stay on the device with it. */
  const dropWords = useCallback((path: string) => {
    for (const at of [...kept.current.keys()]) if (at === path || at.startsWith(`${path}/`)) release(at);
  }, [release]);

  return { unsavedPaths, keepWords, wordsSaved, dropWords, wentOn, saveAgainRef };
}

export type UnsavedWordsValues = ReturnType<typeof useUnsavedWords>;
