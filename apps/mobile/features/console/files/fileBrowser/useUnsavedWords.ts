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
import type { Draft } from "../../../offline/cache";
import type { OfflineNotes } from "../../../offline/offlineNotes/contract";
import { toFileError } from "../browser";
import { rekeyPath } from "../optimistic";
import type { FileError } from "../types";
import { typedOn } from "./useFollowRename";
import type { BrowserStateValues } from "./useBrowserState";
import type { FileActionsValues } from "./useFileActions";
import type { NoteReadsValues } from "./useNoteReads";
import type { OpenNoteValues } from "./useOpenNote";
import type { OfflineQueueValues } from "./useOfflineQueue";

/** Waits before each try. Past the third the line is up, and the last wait repeats. */
export const RETRY_WAITS_MS = [2_000, 10_000, 30_000, 120_000, 600_000] as const;
/** How many quiet tries there are before the person is told. */
export const QUIET_TRIES = 3;

export interface FailedSave {
  /** The workspace the words belong to, and its copies on this device, whichever is open when the save fails. */
  workspaceId: string;
  device: Pick<OfflineNotes, "forgetDraft" | "keepUnsent" | "maySave">;
  path: string;
  text: string;
  /** The version the words were typed on; `null` for a new note's first save. */
  baseEtag: string | null;
  /** `null` when nothing answered. */
  error: FileError | null;
  /** What the note said when the words were typed, where that is known: a newer version still saying it is nobody's work. */
  over?: readonly string[];
  /** `goneSoFar()` when the save went out: only a note that went somewhere after that took these words with it. */
  after?: number;
  /** The note has been renamed or moved since, and its version may have changed with it: a retry reads it first. */
  moved?: boolean;
  /** The name they had before a folder over it was renamed or moved, until a read finds the note at the new one. */
  was?: string;
}

interface Kept extends FailedSave {
  tries: number;
  /** Somebody else moved the note out of this name, which still leads to it: nothing done to the name here is done to these. */
  away?: boolean;
  /** Retrying can't fix it: the note moved on, or the save was refused for good. */
  stuck: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

type UnsavedWordsDeps =
  & Pick<FileActionsValues, "archiveEntry" | "moveEntry" | "restoreTrashEntry" | "trashEntry" | "workspaceId" | "writeNote">
  & Pick<BrowserStateValues, "autosave" | "editor" | "editorRef" | "notFound" | "opening" | "renamed">
  & Pick<OpenNoteValues, "openedWith">
  & Pick<NoteReadsValues, "probeNotePath" | "readRaw">
  & Pick<OfflineQueueValues, "offline" | "offlineRef">;

const NONE: readonly string[] = [];
const within = (path: string, at: string) => path === at || path.startsWith(`${at}/`);

export function useUnsavedWords(deps: UnsavedWordsDeps) {
  const {
    archiveEntry: archiveOnServer, autosave, moveEntry: moveOnServer, restoreTrashEntry: restoreOnServer, trashEntry: trashOnServer, writeNote,
    editor, editorRef, notFound, offline, offlineRef, openedWith, opening, probeNotePath, readRaw, renamed, workspaceId,
  } = deps;
  const [unsavedPaths, setUnsavedPaths] = useState<readonly string[]>(NONE);
  const kept = useRef(new Map<string, Kept>());
  /** Paths on their way somewhere else on the server: nothing is written to one until it has got there. */
  const leaving = useRef<string[]>([]);
  /** Where notes have gone since, oldest first (`null` is the trash), for a save sent before that answers after. */
  const gone = useRef<{ from: string; to: string | null; turn: number }[]>([]);
  const turns = useRef(0);
  const goneSoFar = useCallback(() => turns.current, []);
  /** Words whose note went to the trash without them, for when it is put back. */
  const trashed = useRef<FailedSave[]>([]);
  /** A closed console sends nothing more. What it kept is on the device. */
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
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
    // Signed out, or signing out: what was left behind is not sent.
    if (!alive.current || !device.maySave()) return;
    // Asked again when the connection is back, or when the note has got where it is going.
    if (device.reachability === "offline" || leaving.current.some((at) => within(path, at))) return;
    if (one.moved === true) {
      const now = await readRaw(path);
      if (kept.current.get(path) !== one || !wentOn(path) || !alive.current || !device.maySave()) return;
      if (now === null && (await strayed(one))) return;
      if (kept.current.get(path) !== one || !wentOn(path)) return;
      if (now === null) return void keepWords({ ...one, error: null });
      if (now.path !== path) return elsewhere(one);
      if (now.text === one.text) {
        device.forgetDraft(path);
        return release(path);
      }
      if (now.etag !== one.baseEtag && one.over?.includes(now.text) !== true) return void keepWords({ ...one, error: { code: "CONFLICT", message: "", currentEtag: now.etag } });
      kept.current.set(path, { ...one, baseEtag: now.etag, moved: false, was: undefined });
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
    if (one.timer !== null) clearTimeout(one.timer);
    one.timer = null;
    if (!alive.current) return;
    const wait = RETRY_WAITS_MS[Math.min(one.tries, RETRY_WAITS_MS.length) - 1]!;
    if (!one.stuck) one.timer = setTimeout(() => void attemptRef.current(one.path), wait);
  }, []);

  /**
   * Somebody else moved this note. Its words stay under the name they were typed under, and the person is asked at once:
   * **Open note** opens it where it is now, with them (`openedWith`).
   */
  const elsewhere = (one: Kept) => {
    one.stuck = true;
    one.away = true;
    draw();
  };

  /** Not where its folder went: somebody else may have taken the note out first, and only its old name leads to it. */
  const strayed = async (one: Kept): Promise<boolean> => {
    if (one.was === undefined) return false;
    const old = await readRaw(one.was);
    if (old === null || old.path === one.was || old.path === one.path) return false;
    if (kept.current.get(one.path) !== one || kept.current.has(one.was)) return false;
    const back: Kept = { ...one, path: one.was, was: undefined };
    release(one.path);
    kept.current.set(back.path, back);
    elsewhere(back);
    await one.device.keepUnsent({ path: back.path, text: back.text, baseEtag: back.baseEtag, savedAt: Date.now() });
    one.device.forgetDraft(one.path);
    return true;
  };

  /** A save of a note that is not on screen failed: keep its words, and save them again. Answers once they are on the device. */
  const keepWords = useCallback(async (failed: FailedSave): Promise<void> => {
    const { error, device } = failed;
    if (failed.workspaceId !== openWorkspace.current) {
      // Another workspace is open now: they wait on the device, and are tried when theirs is open again.
      await device.keepUnsent({ path: failed.path, text: failed.text, baseEtag: failed.baseEtag, savedAt: Date.now() });
      return;
    }
    // The note may have moved since that save went out. One in the trash took its words with it.
    let at: string | null = failed.path;
    for (const move of gone.current) if (at !== null && failed.after !== undefined && move.turn > failed.after && within(at, move.from)) at = move.to === null ? null : rekeyPath(at, move.from, move.to);
    if (at === null) {
      trashed.current.push(failed);
      offlineRef.current.rememberDraft({ path: failed.path, text: failed.text, baseEtag: failed.baseEtag, savedAt: Date.now() });
      return;
    }
    const path = at;
    const before = kept.current.get(path);
    if (before?.timer != null) clearTimeout(before.timer);
    const outcome = error === null ? "failed" : classifyWriteFailure(error).kind;
    const one: Kept = {
      ...failed,
      ...(path === failed.path ? {} : { was: failed.path, moved: failed.baseEtag !== null }),
      after: undefined,
      path,
      over: failed.over ?? before?.over,
      tries: (before?.text === failed.text ? before.tries : 0) + 1,
      // A note just renamed can be missing for a moment under its new name.
      stuck: (outcome === "rejected" && !(failed.moved === true && error?.code === "FILE_NOT_FOUND")),
      timer: null,
    };
    kept.current.set(path, one);
    if (outcome !== "conflict") schedule(one);
    draw();
    one.text = (await device.keepUnsent({ path, text: one.text, baseEtag: one.baseEtag, savedAt: Date.now() })) ?? one.text;
    if (outcome !== "conflict") return;
    // Refused for a newer version, which can be this device's own save with its answer lost, or the note not there yet.
    const now = await readRaw(path);
    if (kept.current.get(path) !== one) return;
    // Moved by somebody else, or in another window.
    if (now !== null && now.path !== path) return elsewhere(one);
    if (now?.text === one.text) {
      device.forgetDraft(path);
      return release(path);
    }
    if (now !== null && (now.text === failed.text || one.over?.includes(now.text) === true)) one.baseEtag = now.etag;
    else one.stuck = now !== null;
    schedule(one);
    draw();
  }, [draw, readRaw, release, schedule]);

  /** A save was refused. Whether its note is on screen to say so itself; if it isn't, its words are looked after here. */
  const refusedHere = useCallback((failed: FailedSave): boolean => {
    if (wentOn(failed.path)) void keepWords(failed);
    // Renamed since on screen, it was refused for its old name, and the editor saves the words under the new one.
    return editorRef.current.path === failed.path;
  }, [keepWords, wentOn]);

  /** Put back in the editor as it opened, they are saved again from there. */
  const resave = (path: string, text: string) => {
    const shown = editorRef.current;
    if (shown.path === path && shown.status === "dirty" && shown.draft === text) autosave.edited(path);
  };

  // Kept by an earlier visit: tried again as soon as this workspace is open.
  useEffect(() => {
    if (!offline.ready || workspaceId === null) return;
    let gone = false;
    void offlineRef.current.unsentDrafts().then((drafts) => {
      if (gone) return;
      for (const { path, text, baseEtag } of drafts) {
        if (editorRef.current.path === path) resave(path, text);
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
    leaving.current = [];
    gone.current = [];
    trashed.current = [];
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
    if (settled !== null) {
      trashed.current = trashed.current.filter((one) => one.path !== settled);
      const text = kept.current.get(settled)?.text;
      release(settled);
      if (text !== undefined) resave(settled, text);
      // Opened by the name it had, with the words that waited there: they are this note's draft now.
      const adopted = openedWith.current;
      openedWith.current = null;
      if (adopted !== null && adopted.to === settled) {
        const { path, draft } = adopted;
        if (draft === null) {
          // Nothing was on the device: the note has them, or it is locked, and a locked note's words are not kept there.
          if (editor.encrypted === true || kept.current.get(path)?.text === editor.baseline) release(path);
          return;
        }
        release(path);
        const device = offlineRef.current;
        const mine: Draft = { path: settled, text: draft.text, baseEtag: draft.baseEtag, savedAt: Date.now() };
        device.rememberDraft(mine);
        // Written down under the new name before the old copy goes: the app can close at any moment.
        void device.storeDraft(mine).then(() => {
          device.forgetDraft(path);
          if (device.pendingFor(path)?.text !== draft.text) return;
          device.dropQueued(path);
          // Whatever was asked of the folder waited behind them.
          device.drain();
        }).catch(() => {});
        resave(settled, draft.text);
      }
    }
    const lost = notFound === null ? undefined : kept.current.get(notFound);
    if (lost !== undefined) letGo(lost);
  }, [notFound, release, settled]);

  /**
   * This person moved the notes at `from` to `to`, and their words go with them. A note has one draft on a device, so
   * words that meet others there stay under the old name, are tried again, and asked for if that doesn't help.
   */
  const moveWords = useCallback((from: string, to: string) => {
    for (const one of [...kept.current.values()]) {
      if (one.away === true || !within(one.path, from)) continue;
      const { device } = one;
      const path = rekeyPath(one.path, from, to)!;
      const shown = editorRef.current;
      if (shown.path === path && shown.draft === one.text) {
        release(one.path);
        device.forgetDraft(one.path);
        resave(path, one.text);
        continue;
      }
      if (kept.current.has(path) || shown.path === path) {
        one.moved = true;
        schedule(one);
        continue;
      }
      // The name was free, so a draft still under it is of a note that has gone.
      device.forgetDraft(path);
      release(one.path);
      // Its heading may have followed its name.
      const over = one.over?.flatMap((text) => typedOn({ etag: one.baseEtag, baseline: text }, one.path, path).over);
      // One that was never saved is not anywhere to be read, or taken away by anybody.
      const moved = one.baseEtag !== null && (one.path !== from || over !== undefined);
      void keepWords({ ...one, path, error: null, over, moved, was: one.path === from ? one.was : one.was ?? one.path }).then(() => device.forgetDraft(one.path));
    }
  }, [keepWords, release, schedule]);

  // Renamed or moved without passing through here: by the queue, or as a new note's first save took another name.
  useEffect(() => {
    if (renamed !== null && !leaving.current.some((at) => within(renamed.from, at))) moveWords(renamed.from, renamed.to);
  }, [renamed]);

  /** Nothing more is written for this note, and nothing asked: the words stay as its draft, as any others would. */
  const letGo = (one: Kept) => {
    release(one.path);
    trashed.current.push(one);
    offlineRef.current.rememberDraft({ path: one.path, text: one.text, baseEtag: one.baseEtag, savedAt: Date.now() });
  };

  /** Run a change of where `from` is with nothing written there meanwhile. */
  const whileLeaving = async <T,>(from: string, work: () => Promise<T>): Promise<T> => {
    leaving.current.push(from);
    try {
      return await work();
    } finally {
      const at = leaving.current.indexOf(from);
      if (at !== -1) leaving.current.splice(at, 1);
      for (const one of kept.current.values()) if (within(one.path, from)) schedule(one);
    }
  };
  const wentTo = (workspace: string, from: string, to: string | null) => {
    if (workspace !== openWorkspace.current) return;
    turns.current += 1;
    gone.current.push({ from, to, turn: turns.current });
    if (to !== null) return moveWords(from, to);
    for (const one of [...kept.current.values()]) if (one.away !== true && within(one.path, from)) letGo(one);
  };

  const moveEntry = useCallback<typeof moveOnServer>((args) => whileLeaving(args.from, async () => {
    const done = await moveOnServer(args);
    wentTo(args.workspaceId, args.from, args.to);
    return done;
  }), [moveOnServer]);
  const archiveEntry = useCallback<typeof archiveOnServer>((args) => whileLeaving(args.path, async () => {
    const done = await archiveOnServer(args);
    wentTo(args.workspaceId, args.path, done.to);
    return done;
  }), [archiveOnServer]);
  /** Write kept words into their note now. False when they have nowhere to go; it throws when they may yet. */
  const putIn = async (workspace: Parameters<typeof writeNote>[0]["workspaceId"], one: Kept): Promise<boolean> => {
    let base = one.baseEtag;
    let refused = false;
    for (let read = one.moved === true; ; read = true) {
      if (read) {
        // Its version can have moved on with nobody else's words in it: a rename, or this device's own save landing unheard.
        const now = await readRaw(one.path);
        if (now === null) {
          if (await strayed(one)) return false;
          if ((await probeNotePath(one.path)).kind === "missing") return false;
          throw new Error("The note could not be read.");
        }
        if (now.text === one.text) return true;
        if (now.path !== one.path) {
          elsewhere(one);
          return false;
        }
        if ((now.etag === base ? refused : one.over?.includes(now.text) !== true)) return false;
        base = now.etag;
      }
      try {
        await writeNote({ workspaceId: workspace, path: one.path, text: one.text, ...(base === null ? {} : { expectedEtag: base }) });
        return true;
      } catch (thrown) {
        const { kind } = classifyWriteFailure(toFileError(thrown));
        if (kind === "failed" || kind === "later") throw thrown;
        if (kind !== "conflict") return false;
        refused = true;
      }
    }
  };
  /** Words waiting for a note in here go into it first, so Restore has them. Those that can't yet stop it. */
  const trashEntry = useCallback<typeof trashOnServer>((args) => whileLeaving(args.path, async () => {
    for (const one of [...kept.current.values()]) {
      if (one.away === true || !within(one.path, args.path)) continue;
      if (one.stuck) {
        // Asked for because the note was changed; it can have been taken out of here since.
        const now = one.baseEtag === null ? null : await readRaw(one.path);
        if (now === null && one.baseEtag !== null && (await probeNotePath(one.path)).kind !== "missing") throw new Error("The note could not be read.");
        if (now !== null && now.path !== one.path) elsewhere(one);
        continue;
      }
      // Somebody else's newer version, or a note that is gone: these words have nowhere to go, and it is being deleted.
      if (!(await putIn(args.workspaceId, one))) continue;
      one.device.forgetDraft(one.path);
      if (kept.current.get(one.path) === one) release(one.path);
    }
    const done = await trashOnServer(args);
    wentTo(args.workspaceId, args.path, null);
    return done;
  }), [probeNotePath, readRaw, trashOnServer, writeNote]);
  /** Back out of the trash, a note's words are its own again. */
  const restoreTrashEntry = useCallback<typeof restoreOnServer>(async (args) => {
    const done = await restoreOnServer(args);
    if (args.workspaceId !== openWorkspace.current) return done;
    gone.current = gone.current.filter((move) => move.to !== null || !(within(move.from, args.to) || within(args.to, move.from)));
    const back = trashed.current.filter((one) => within(one.path, args.to));
    trashed.current = trashed.current.filter((one) => !back.includes(one));
    for (const one of back) void keepWords({ ...one, error: null, moved: true });
    return done;
  }, [keepWords, restoreOnServer]);

  /** The queue is about to move or delete `path`: words waiting in it are queued ahead of that. */
  const queueWords = useCallback((path: string) => {
    for (const one of [...kept.current.values()]) {
      if (one.away === true || !within(one.path, path)) continue;
      const device = offlineRef.current;
      device.queueSave({ path: one.path, text: one.text, baseEtag: one.baseEtag });
      device.forgetDraft(one.path);
      release(one.path);
    }
  }, [release]);

  return { unsavedPaths, goneSoFar, keepWords, wordsSaved, queueWords, refusedHere, wentOn, saveAgainRef, archiveEntry, moveEntry, restoreTrashEntry, trashEntry };
}

export type UnsavedWordsValues = ReturnType<typeof useUnsavedWords>;
