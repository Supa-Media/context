import { rewriteNote, writeNoteProperties } from "../console/files/listBlock/writeProperty";
import { setNoteLede } from "../console/files/folderPage/lede";
import type { FolderListSource, ListNote, ListSource } from "../console/files/listBlock/model";
import type { OpenNote } from "../console/files/types";
import { currentEpoch } from "./epoch";
import type { CacheScope } from "./keys";
import { forgetMirroredNote, mirroredBodyAt, putMirroredNotes, type Needed } from "./mirror";
import { onMirrorListed, onMirrorNotesChanged, publishMirrorNotesChanged, requestMirrorFolder } from "./mirrorEvents";
import { mirroredListNotes } from "./mirrorLists";
import { frontsFirst } from "./frontsFirst";
import { entryAt, frontsHeld, knownAbsent } from "./mirrorNotes";
import type { MirrorStore } from "./mirrorStoreCore";
import { onBucketWrite } from "../console/files/bucketWrites";
import { FRONT_NOTES } from "../../../mcp/src/lists/grammar.js";
import { serverFrontNotes, tableListNotes, type ServerListIO } from "./serverLists";
import { keepsCompleteTree } from "./keepCompleteTree";
import { isServerRefusal } from "../console/files/browser/errors";
import { isReadCancelled, ReadCancelled, type FolderReadOptions } from "../console/files/readCancelled";

/**
 * Where the console's folder lists read their notes, and the one road a list
 * write takes — `useFolderLists` without React, so it can be driven with a
 * store and a bucket in a test.
 *
 * **Reads** come from the server whenever it can be reached (decided by the
 * owner, 2026-10-08: "when connected to the internet we should always be
 * using server"), through `tableListNotes`: the Convex tree's parsed front
 * matter, with no note read for it (decided by the owner, 2026-10-13). This device's copy at one
 * clearance (`mirroredListNotes`) answers only offline, and only where there
 * is one: the desktop and phone apps. A browser keeps no copy at all. A list
 * re-reads after its own writes, after any write announced on the bucket bus,
 * and whenever the mirror commits a new listing or new bodies.
 *
 * **A write** reads the note from the bucket, changes one frontmatter line and
 * writes it back against the version read (`writeNoteProperty`). Then it
 * reads the note back and puts that into the mirror, and says so. That last
 * step is the fix for "I refresh and it goes back": a list draws from the
 * mirror, and without it the mirror kept the old copy until a sync happened to
 * fetch the note — while the page showed the new value only as an overlay held
 * in memory, which a refresh drops. Read back rather than composed from the
 * text sent: the bucket may have merged the write into someone's typing
 * (docs/decisions/collaboration.md), a new front note needs the visibility
 * fields a listing carries and a write result does not, and `putMirroredNotes`
 * keeps the ancestor any queued edit still needs.
 *
 * The write-back is a copy, never the change: if it fails, the write stands
 * and the next sync brings the note.
 */

export interface FolderListIO extends ServerListIO {
  readNote(path: string, signal?: AbortSignal): Promise<OpenNote & { updatedAt?: number }>;
  /**
   * A note's words for a page to draw (a description), read the quick way where there is one; `null` where it could
   * not answer, and `readNote` is asked. Never used for a read a write follows: its version is not the editor's.
   */
  peekNote?(path: string, signal?: AbortSignal): Promise<{ text: string; encrypted: boolean } | null>;
  /** The front notes of `folders` (no text), read the quick way; `null` where it could not answer, and `readNotes` is asked. */
  frontNotes?(folders: readonly string[], options?: FolderReadOptions): Promise<ListNote[] | null>;
  /** Every `about.md` beneath `folder`, read the quick way; `null` where it could not answer, and the folder is listed. */
  aboutNotes?(folder: string, signal?: AbortSignal): Promise<ListSource | null>;
  /** `expectedEtag` undefined is a create, refused if the note exists. */
  writeNote(path: string, text: string, expectedEtag: string | undefined, onlyCurrent?: true, expectedNoteId?: string): Promise<{ path: string }>;
}

export interface FolderListInputs {
  workspaceId: string;
  /** The clearance the reader's role gives; copies are filed under it. */
  scope: CacheScope;
  canEdit: boolean;
  io: FolderListIO;
  openMirror: () => Promise<MirrorStore | null>;
  /** Which versions local work is based on — `neededEtags`. */
  needed: (workspaceId: string) => Promise<Needed>;
  /** False only when the device is known to be offline: then the mirror answers. */
  online: () => boolean;
  /**
   * The phone and desktop apps (`deviceFirst.ts`): a list is drawn from this
   * device's copy at once and the server's answer replaces it when it lands.
   * Absent or false, online lists wait for the server, as a browser tab does.
   */
  deviceFirst?: boolean;
}

/** Whether two lists hold the same notes at the same versions, and the second brings no sheets the first could not. */
function sameNotes(copy: ListSource, list: ListSource): boolean {
  if (copy.notes.length !== list.notes.length || copy.complete !== list.complete || (list.sheets ?? []).length > 0) return false;
  const held = new Map(copy.notes.map((note) => [note.path, note]));
  return list.notes.every((note) => {
    const mine = held.get(note.path);
    return mine !== undefined && note.rawEtag !== undefined && mine.rawEtag === note.rawEtag && mine.noteId === note.noteId && (note.updatedAt === undefined || mine.updatedAt === note.updatedAt) && (note.lifecycle?.etag ?? null) === null;
  });
}

/** How long a server answer stands before a reload asks again behind it. */
export const LIST_REFRESH_MS = 15_000;

/** How often the mirror's "something changed" signals may re-read a list; a write re-reads at once. */
export const LIST_SIGNAL_FLOOR_MS = 15_000;

/**
 * After notes were created, moved or removed outside `setProperty` — a
 * project List adding or nesting a task — `remember` reads `written` back
 * into this device's copy and drops `gone` from it, so a reload draws what
 * was saved rather than waiting for a sync ("A list write is what this
 * device holds afterwards"). Best effort: a failure leaves the next sync to
 * bring them. Absent for a reader who may not write.
 */
export interface ListWriteBack {
  remember?(written: readonly string[], gone: readonly string[]): Promise<void>;
}

export function folderListSource({ workspaceId, scope, canEdit, io, openMirror, needed, online, deviceFirst = false }: FolderListInputs): FolderListSource & ListWriteBack {
  // A delayed write-back belongs to the session that opened this source.
  const epoch = currentEpoch();
  let changeCount = 0;
  const listeners = new Set<() => void>();
  const changed = () => {
    changeCount += 1;
    for (const listener of [...listeners]) listener();
  };
  /** Written here or named by the server, perhaps before the copy's list heard of it. */
  const named = new Set<string>();
  const signalFor = (options?: FolderReadOptions) => options?.signal ?? new AbortController().signal;
  type Listed = Awaited<ReturnType<typeof tableListNotes>>;
  /*
    Device-first lists (owner, 2026-11-09: the phone's copy answers first).
    The last server answer per list, and the request asking for the next one.
    A reload is answered from here at once, and asks the server again behind
    it once the answer is `LIST_REFRESH_MS` old or something was written; a
    new answer that differs tells the subscribers, whose reload then reads it.
    An answer equal to the one shown tells nobody, so a reload never loops; nor
    does a first answer that is what the copy already drew, which redrew every
    page a moment after it opened (2027-01-02).
  */
  const answered = new Map<string, { list: Listed; at: number }>();
  /** What the copy answered, until the server's first answer. */
  const copied = new Map<string, Listed>();
  const asking = new Map<string, { epoch: number; promise: Promise<Listed> }>();
  /** The newest epoch asked per list: an older request that settles late never changes shared state. */
  const latestEpoch = new Map<string, number>();
  const stale = () => {
    fronts.stale();
    for (const each of answered.values()) each.at = 0;
  };
  /*
    The last complete server answer per list, and per set of front folders
    (SUPA-242, piece 2). While the workspace's object restarts in a deploy,
    the server fails or answers "not yet", and drawing that as the folder
    emptied the Bots page and a bot's card until a reload. So an answer the
    server could not finish never replaces a complete one already drawn, and
    a failure is answered with the complete one; a new complete answer swaps
    in at once. Behind `keepsCompleteTree`, the piece's off switch.
  */
  const lastComplete = new Map<string, Listed>();
  const lastFront = new Map<string, readonly ListNote[]>();
  const keepComplete = (key: string, list: Listed): Listed => {
    if (!interrupted(list)) {
      lastComplete.set(key, list);
      return list;
    }
    return (keepsCompleteTree() ? lastComplete.get(key) : undefined) ?? list;
  };
  /**
   * What a failure may be answered with. Never after a refusal: a list kept after the server refused this reader shows
   * exactly what the refusal withheld, so the refusal drops it instead.
   */
  const heldComplete = (key: string, error: unknown): Listed | undefined => {
    if (isServerRefusal(error)) {
      lastComplete.delete(key);
      return undefined;
    }
    return keepsCompleteTree() ? lastComplete.get(key) : undefined;
  };
  /** The device's copy, narrowed to a folder page's levels where `depth` asks, as the server narrows its answer. */
  const mirroredLevel = async (store: MirrorStore, folder: string, subfolders: boolean, depth?: number): Promise<Listed | null> => {
    return await mirroredListNotes(store, scope, workspaceId, folder, depth === undefined ? subfolders : true, depth);
  };
  const ask = (key: string, folder: string, subfolders: boolean, depth?: number, options?: FolderReadOptions): Promise<Listed> => {
    const runEpoch = options?.epoch ?? changeCount;
    const running = asking.get(key);
    if (running !== undefined && running.epoch >= runEpoch) return running.promise;
    const latest = latestEpoch.get(key);
    if (latest === undefined || runEpoch > latest) latestEpoch.set(key, runEpoch);
    const entry: { epoch: number; promise: Promise<Listed> } = { epoch: runEpoch, promise: Promise.resolve({ notes: [], complete: false }) };
    const request = tableListNotes(io, folder, subfolders, depth, signalFor(options)).then(
      (answer) => {
        if (asking.get(key) === entry) asking.delete(key);
        // A newer request superseded this one: answer its own caller without touching shared state or the epoch.
        if (latestEpoch.get(key) !== entry.epoch) {
          return interrupted(answer) && keepsCompleteTree() ? (lastComplete.get(key) ?? answer) : answer;
        }
        for (const sheet of answer.sheets ?? []) named.add(sheet.path);
        const list = keepComplete(key, answer);
        const before = answered.get(key);
        // Never cache an unavailable empty answer for LIST_REFRESH_MS: the next open should ask again.
        const answers = list.notes.length > 0 || list.complete;
        if (answers) answered.set(key, { list, at: Date.now() });
        const copy = copied.get(key);
        copied.delete(key);
        // With nothing drawn yet, whoever asked draws this answer itself, or asks again where it is none.
        const other = copy === undefined ? !answers : !sameNotes(copy, list);
        if (before === undefined ? other : JSON.stringify(before.list) !== JSON.stringify(list)) changed();
        return list;
      },
      (error: unknown) => {
        if (asking.get(key) === entry) asking.delete(key);
        if (latestEpoch.get(key) === entry.epoch && isServerRefusal(error)) lastComplete.delete(key);
        throw error;
      },
    );
    entry.promise = request;
    asking.set(key, entry);
    return request;
  };
  const loadDeviceFirst = async (folder: string, subfolders: boolean, depth?: number, options?: FolderReadOptions): Promise<Listed | null> => {
    const key = JSON.stringify([folder, subfolders, depth ?? null]);
    const served = answered.get(key);
    if (served !== undefined) {
      if (options?.ahead !== true && Date.now() - served.at >= LIST_REFRESH_MS) void ask(key, folder, subfolders, depth, { epoch: changeCount }).catch(() => {});
      return served.list;
    }
    const request = options?.ahead === true ? null : ask(key, folder, subfolders, depth, options);
    // Settled here only when nobody below waits on it, so a failure is never unhandled.
    request?.catch(() => {});
    const store = await openMirror().catch(() => null);
    const device = store === null ? null : await mirroredLevel(store, folder, subfolders, depth).catch(() => null);
    const landed = answered.get(key);
    if (landed !== undefined) return landed.list;
    /*
      A copy with nothing in it is not drawn: an empty list on screen reads as
      "nothing here", which a list not yet downloaded is not. Those wait for
      the server, and fall back to the copy if it fails.
    */
    if (device !== null && device.notes.length > 0) {
      if (request !== null) copied.set(key, device);
      return device;
    }
    try {
      // Asked ahead it has no signal: a page opened meanwhile stands on the same request.
      return await (request ?? ask(key, folder, subfolders, depth, { epoch: changeCount }));
    } catch (error) {
      if (isReadCancelled(error)) throw error;
      if (device !== null) return device;
      throw error;
    }
  };
  const askFront = async (folders: readonly string[], options?: FolderReadOptions): Promise<readonly ListNote[]> => {
    const key = JSON.stringify(folders);
    try {
      // A gateway that failed throws here, to the device's copy: never the control plane, which asks the same object.
      const frontOptions: FolderReadOptions = { ...options, epoch: options?.epoch ?? changeCount };
      const quick = io.frontNotes === undefined ? null : await io.frontNotes(folders, frontOptions);
      const front = quick ?? (await serverFrontNotes(io, folders, signalFor(frontOptions)));
      lastFront.set(key, front);
      return front;
    } catch (error) {
      // A restart mid-deploy is answered with the front notes this list last read, rather than none (a bot "with no
      // card"). Never after a refusal, for the reason `heldComplete` gives.
      if (!isReadCancelled(error) && isServerRefusal(error)) lastFront.delete(key);
      throw error;
    }
  };
  const fronts = frontsFirst({
    held: async (folders) => {
      const store = await openMirror().catch(() => null);
      return store === null ? null : frontsHeld(store, scope, workspaceId, folders);
    },
    ask: askFront,
    changed,
    refreshMs: LIST_REFRESH_MS,
  });
  const isAbout = (path: string) => path.endsWith("/about.md");
  /** A whole listing cut to the about notes, for a source that cannot list those alone. */
  const aboutsOf = (list: Listed): Listed => ({
    notes: list.notes.filter((note) => isAbout(note.path)),
    complete: list.complete,
    ...(list.missing === undefined ? {} : { missing: list.missing.filter(isAbout) }),
  });
  return {
    tabKey: `${scope}:${workspaceId}`,
    changeEpoch: () => changeCount,
    load: async (folder, subfolders, depth, options) => {
      if (online() && deviceFirst) return loadDeviceFirst(folder, subfolders, depth, options);
      if (online()) {
        const key = JSON.stringify([folder, subfolders, depth ?? null]);
        try {
          // One query a page; where the server cannot answer yet the List is
          // drawn incomplete rather than read note by note from the bucket —
          // or, where it answered completely before, as it did then.
          return keepComplete(key, await tableListNotes(io, folder, subfolders, depth, signalFor(options)));
        } catch (error) {
          if (isReadCancelled(error)) throw error;
          // The last complete answer this session, where there is one: what the server said a moment ago.
          const held = heldComplete(key, error);
          if (held !== undefined) return held;
          // The server did not answer: the device's copy, where there is one, rather than nothing.
          const store = await openMirror().catch(() => null);
          if (store === null) throw error;
          return mirroredLevel(store, folder, subfolders, depth);
        }
      }
      const store = await openMirror();
      if (store === null) return null;
      return mirroredLevel(store, folder, subfolders, depth);
    },
    loadAbouts: async (folder, options) => {
      const key = JSON.stringify(["abouts", folder]);
      const device = async () => {
        const store = await openMirror().catch(() => null);
        const list = store === null ? null : await mirroredListNotes(store, scope, workspaceId, folder, true);
        return list === null ? null : aboutsOf(list);
      };
      if (!online()) return device();
      try {
        const signal = signalFor(options);
        if (signal.aborted) throw new ReadCancelled();
        const quick = io.aboutNotes === undefined ? null : await io.aboutNotes(folder, signal);
        if (signal.aborted) throw new ReadCancelled();
        const answer = quick ?? aboutsOf(await tableListNotes(io, folder, true, undefined, signal));
        return keepComplete(key, answer);
      } catch (error) {
        if (isReadCancelled(error)) throw error;
        const held = heldComplete(key, error) ?? (await device().catch(() => null));
        if (held === null) throw error;
        return held;
      }
    },
    loadFront: async (folders, options) => {
      const offlineFront = async () => {
        const store = await openMirror().catch(() => null);
        if (store === null) return [];
        const out = [];
        for (const folder of folders) {
          const listed = await mirroredListNotes(store, scope, workspaceId, folder, false);
          for (const note of listed?.notes ?? []) {
            if (FRONT_NOTES.includes(note.path.slice(note.path.lastIndexOf("/") + 1))) out.push(note);
          }
        }
        return out;
      };
      if (online()) {
        try {
          return await (deviceFirst ? fronts.load(folders, options) : askFront(folders, options));
        } catch (error) {
          if (isReadCancelled(error)) throw error;
          const held = keepsCompleteTree() ? lastFront.get(JSON.stringify(folders)) : undefined;
          return held ?? (await offlineFront());
        }
      }
      return await offlineFront();
    },
    readBody: async (path, options) => {
      /*
        Online, the bucket through the server, which applies the reader's
        clearance. Offline (or if the server fails), this device's copy, read
        at exactly the clearance the lists are (`mirroredListNotes`' rule), so
        a team reader is never handed a body filed under private.
      */
      const fromServer = async () => {
        const signal = signalFor(options);
        if (signal.aborted) throw new ReadCancelled();
        const quick = io.peekNote === undefined ? null : await io.peekNote(path, signal).catch((error: unknown) => {
          if (isReadCancelled(error)) throw error;
          if (signal.aborted) throw new ReadCancelled();
          return null;
        });
        if (signal.aborted) throw new ReadCancelled();
        if (quick !== null) return { text: quick.encrypted ? "" : quick.text, encrypted: quick.encrypted };
        let note: Awaited<ReturnType<FolderListIO["readNote"]>>;
        try {
          note = await io.readNote(path, signal);
        } catch (error) {
          if (isReadCancelled(error)) throw error;
          if (signal.aborted) throw new ReadCancelled();
          throw error;
        }
        if (signal.aborted) throw new ReadCancelled();
        return { text: note.encrypted === true ? "" : note.text, encrypted: note.encrypted === true };
      };
      const fromCopy = async () => {
        const store = await openMirror().catch(() => null);
        if (store === null) return null;
        const entry = await entryAt(store, scope, workspaceId, path);
        if (entry?.encrypted === true) return { text: "", encrypted: true };
        const text = entry === undefined ? null : await mirroredBodyAt(store, scope, workspaceId, entry);
        return text === null ? null : { text, encrypted: false };
      };
      if (online()) {
        if (options?.ahead === true) {
          const held = await fromCopy().catch(() => null);
          if (options.signal?.aborted === true) throw new ReadCancelled();
          if (held !== null) return held;
        }
        // Every project is asked for its steps by name, and most have none: the list on this device says so.
        if (options?.guessed === true && !named.has(path)) {
          const store = await openMirror().catch(() => null);
          const absent = store !== null && (await knownAbsent(store, scope, workspaceId, path).catch(() => false));
          if (options?.signal?.aborted === true) throw new ReadCancelled();
          if (absent) return null;
        }
        try {
          return await fromServer();
        } catch (error) {
          if (isReadCancelled(error)) throw error;
          // A read whose caller has gone is never an answer, whatever its abandoned request did.
          if (options?.signal?.aborted === true) throw new ReadCancelled();
          // Fall through to the device's copy.
        }
      }
      const held = await fromCopy();
      if (held !== null) return held;
      if (online()) return null;
      try {
        return await fromServer();
      } catch (error) {
        if (isReadCancelled(error)) throw error;
        if (options?.signal?.aborted === true) throw new ReadCancelled();
        return null;
      }
    },
    freshen: (folder) => requestMirrorFolder(workspaceId, folder),
    subscribe: (listener) => {
      /*
        The mirror's signals say "something in this context changed", not
        what: a browser tab's tree walk says it after every page and again at
        the end, as often as every ten seconds while bots write
        (`useMirrorSync`), and a browser list re-reads the server on each. On
        2026-12-13 that put the app's folder listings of one busy workspace
        at about 4,000 an hour and its object fell behind. So a signal
        re-reads at most once per `LIST_SIGNAL_FLOOR_MS`, the last one always
        kept; a write, this list's own or an announced one, re-reads at once.
      */
      let toldAt = -Infinity;
      let waiting: ReturnType<typeof setTimeout> | null = null;
      const tell = () => {
        if (waiting !== null) clearTimeout(waiting);
        waiting = null;
        toldAt = Date.now();
        changeCount += 1;
        listener();
      };
      const signalled = (changed: string) => {
        if (changed !== workspaceId || waiting !== null) return;
        const wait = toldAt + LIST_SIGNAL_FLOOR_MS - Date.now();
        if (wait <= 0) tell();
        else waiting = setTimeout(tell, wait);
      };
      const stopListed = onMirrorListed(signalled);
      const stopNotes = onMirrorNotesChanged(signalled);
      const stopWrites = onBucketWrite((write) => {
        if (write.workspaceId !== workspaceId) return;
        named.add(write.path);
        stale();
        tell();
      });
      listeners.add(tell);
      return () => {
        if (waiting !== null) clearTimeout(waiting);
        waiting = null;
        stopListed();
        stopNotes();
        stopWrites();
        listeners.delete(tell);
      };
    },
    ...(canEdit
      ? {
          setProperty: (path: string, key: string, value: string | null, options?: { create?: boolean; displayedEtag?: string; noteId?: string }, seen?: ListNote["properties"]) =>
            write(path, [[key, value]], options, seen),
          setProperties: (
            path: string,
            changes: readonly (readonly [string, string | readonly string[] | null])[],
            options?: { create?: boolean },
          ) => write(path, changes, options),
          setLede: (path: string, text: string, options?: { create?: boolean }) =>
            rewrite(path, (current) => setNoteLede(current, text), options),
          remember: async (written: readonly string[], gone: readonly string[]) => {
            for (const path of written) named.add(path);
            for (const path of written) await remember(path).catch(() => {});
            if (gone.length > 0) await forget(gone).catch(() => {});
            if (epoch !== currentEpoch()) return;
            stale();
            changed();
          },
        }
      : {}),
  };

  async function forget(paths: readonly string[]): Promise<void> {
    if (epoch !== currentEpoch()) return;
    const store = await openMirror();
    if (store === null) return;
    for (const path of paths) {
      if (epoch !== currentEpoch()) return;
      await forgetMirroredNote(store, epoch, workspaceId, path);
    }
    if (epoch === currentEpoch()) publishMirrorNotesChanged(workspaceId);
  }

  async function write(
    path: string,
    changes: readonly (readonly [string, string | readonly string[] | null])[],
    options?: { create?: boolean; displayedEtag?: string; noteId?: string },
    seen?: ListNote["properties"],
  ): Promise<string | null> {
    return remembering(path, (noteIO) => writeNoteProperties(noteIO, path, changes, options, seen));
  }

  async function rewrite(
    path: string,
    change: (text: string) => { text: string } | { error: string },
    options?: { create?: boolean },
  ): Promise<string | null> {
    return remembering(path, (noteIO) => rewriteNote(noteIO, path, change, options));
  }

  /** Run one write, then read what it wrote back into this device's copy. */
  async function remembering(
    path: string,
    run: (noteIO: Parameters<typeof rewriteNote>[0]) => Promise<string | null>,
  ): Promise<string | null> {
    let written = path;
    const answer = await run({
      read: (at) => io.readNote(at),
      write: async (at, text, expectedEtag, onlyCurrent, expectedNoteId) => {
        written = (await io.writeNote(at, text, expectedEtag, onlyCurrent, expectedNoteId)).path;
      },
    });
    if (answer === null) named.add(written);
    if (answer === null && epoch === currentEpoch()) {
      await remember(written).catch(() => {});
      if (epoch !== currentEpoch()) return answer;
      stale();
      changed();
    }
    return answer;
  }

  async function remember(path: string): Promise<void> {
    if (epoch !== currentEpoch()) return;
    const store = await openMirror();
    if (store === null || epoch !== currentEpoch()) return;
    const note = await io.readNote(path);
    const holds = await needed(workspaceId);
    if (epoch !== currentEpoch()) return;
    const kept = await putMirroredNotes(store, epoch, scope, workspaceId, [note], holds, Date.now());
    if (kept && epoch === currentEpoch()) publishMirrorNotesChanged(workspaceId);
  }
}

/**
 * An answer the server could not finish: it was not ready (`available: false`)
 * or its pages ran out. Those carry no `missing` list. An answer that finished
 * paging but whose facts lag for some notes does carry one, and is the
 * server's real answer for the folder, so it is drawn as before.
 */
function interrupted(list: { complete: boolean; missing?: readonly string[] }): boolean {
  return !list.complete && list.missing === undefined;
}
