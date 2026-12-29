/**
 * What a folder page knows beyond its listing: the device's notes around it,
 * with every value somebody just chose laid over them, and the one write a
 * choice makes.
 *
 * The notes come from the same place a list block's do — `FolderListSource`,
 * which is `useFolderLists` reading this device's copy at the role's
 * clearance — so the page can only ever describe notes the reader could
 * already open. Loaded from the folder itself, with subfolders, and the front
 * notes of every folder above it, since a folder's status list is inherited
 * from the nearest one that declares it (`statuses.ts`).
 *
 * Not from the parent's whole subtree, as it once was so a project's menus
 * could offer the values its siblings use: that was free against a device's
 * copy and ruinous against the server, where opening the Projects Board read
 * every note in the workspace, each one from the bucket (2026-10-08). Where
 * the source can read front notes by name (`loadFront`), the folders above
 * cost one call; elsewhere each is loaded without its subfolders, as before.
 *
 * A choice shows at once: it is laid over the notes until the device's copy
 * says the same thing, and taken back if the write is refused (the sentence
 * saying why is `problem`). Nothing here holds a note's text or writes one;
 * `setProperty` reads, changes one line and writes against the version read.
 */

import type { SeatIO } from "./areas/DelegateBar";
import type { BotsOnTex } from "./areas/TexFirst";
import type { BotRunIO } from "./areas/useBotRunIO";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { FolderListSource, ListNote, ListSource, PropertyValue } from "../listBlock/model";
import { isProjectsFolder, rowsAreProjects } from "./model";
import { isServerRefusal } from "../browser";
import { useBrowserCopy } from "../../../offline/browserCopy";
import { ABOUT_NOTE } from "../paths";
import {
  bodyIsSaved,
  cachedFolder,
  cachedFront,
  folderIsSaved,
  holdsFolder,
  readAbout,
  readFolder,
  readFronts,
  subscribePageCache,
  type FolderRead,
} from "./pageCache";
import { drawSavedPage, keepOpenedPage } from "./savedPage";
import type { TaskHost } from "./tasks/taskHost";
import type { PeekEditing } from "./panel/peekEditing";
import type { ProjectCommentsHost } from "./panel/ProjectComments";
import type { LeadChartRead } from "./projects/useLeadChart";
import type { ProjectLifecycleHost } from "./projects/LifecycleStatus";

/** What a folder page is handed to read and change properties with. */
export interface FolderPageHost {
  readonly source: FolderListSource;
  /** The reader's delegate seat, for the bots page's bar (`areas/DelegateBar.tsx`); absent where the gateway can't be asked. */
  readonly seat?: SeatIO;
  /** The bot runner's IO (`areas/useBotRunIO.ts`); the panel draws Run and Spend only when the gateway says the runner is on. */
  readonly botRun?: BotRunIO;
  /** One kind of bot on the bots page (SUPA-367); absent for a visitor. */
  readonly botsOnTex?: BotsOnTex;
  /** Supplied only from the signed-in membership, never an owner picker or a display name. */
  readonly botOwnerHandle?: string | undefined;
  readonly botsByOwner?: boolean | "pending";
  /** Keys what each viewer last picked; one workspace's folders are not another's. */
  readonly workspaceId: string;
  /** The workspace's people: the owners offered where there is no server to search (`FolderListSource.searchOwners`). */
  readonly people: readonly string[];
  /**
   * The viewer's own name and address, which the List's "Mine" matches
   * owner lines against (resolved to their handle like any owner word).
   * Absent where the page does not know who is looking; Mine is then not offered.
   */
  readonly me?: readonly string[];
  /**
   * Adding, nesting and moving tasks on a project's List, with an undo for
   * each (`tasks/taskHost.ts`). Absent where the console cannot write — and
   * for a member, whose `source` has no `setProperty` — so the List offers
   * none of it.
   */
  readonly tasks?: TaskHost;
  /**
   * The console's one editor, lent to the side peek so a writer types in the
   * note there (`panel/peekEditing.ts`). Absent where there is none to lend —
   * the landing page's demo — and the peek reads the note, read-only.
   */
  readonly editing?: PeekEditing;
  /**
   * A personal workspace: its Areas folder is the plain listing, not seats
   * with owners, since one person owns every area there (owner, 2026-11-24).
   */
  readonly personal?: boolean;
  /**
   * A project's comment threads, read and written in its front note
   * (`panel/ProjectComments.tsx`). Absent otherwise, and the panel draws no Comments section.
   */
  readonly comments?: ProjectCommentsHost;
  /** Each project's lifecycle.csv, read and approved (`projects/LifecycleStatus.tsx`). */
  readonly lifecycle?: ProjectLifecycleHost;
  /** The workspace's org chart, for the Projects page's Leads and Areas (`projects/useLeadChart.ts`); absent, there is none. */
  readonly leadChart?: LeadChartRead;
}

export interface FolderNotes {
  /** Null until the first read lands. */
  readonly notes: readonly ListNote[] | null;
  /**
   * This folder's own front note, read by name ahead of the rest, or null
   * until it lands. The title and description come from it alone, so they
   * need not wait for every note the page's List and Board are drawn from.
   */
  readonly directoryOnly?: boolean;
  readonly front: readonly ListNote[] | null;
  /** False while this device may still be missing some notes. */
  readonly complete: boolean;
  /**
   * True once the read holds every note of this folder (`holdsFolder`), so its
   * statuses and counts can be drawn. A partial read would put items under No
   * status, or count "2 active" for a folder of 5, so a Board or the Projects
   * List draws neither until then (SUPA-312).
   */
  readonly settled: boolean;
  /**
   * True once the read failed, or kept answering without any of this folder's notes, through every retry
   * (`RETRY_AFTER`), or the server refused it: the page says it couldn't load, with `retry`, rather than draw an
   * empty list ("0 active") from a read that never completed (SUPA-312). A list already drawn is kept instead.
   */
  readonly failed: boolean;
  /**
   * Drawn from this browser's saved copy of the page (`savedPage.ts`), so read-only: true until the server has
   * answered for the folder's notes and its about note's words.
   */
  readonly saved: boolean;
  /** Reading the current page failed at least once since it was last answered; a `saved` page then says it is a copy. */
  readonly stale: boolean;
  /** Read the folder again, from the start of the retries. */
  retry(): void;
  /** How many times `retry` was asked, for a read kept beside this one (`areas/useBotsFolder.ts`). */
  readonly round: number;
  readonly canEdit: boolean;
  /** Why the last choice did not land, or null. */
  readonly problem: string | null;
  /** A choice is still on its way to the bucket. */
  readonly saving: boolean;
  choose(target: string, key: string, value: string | null, creates: boolean): Promise<string | null>;
  /** Several properties of one note in one write; drawn at once, like `choose`. */
  chooseMany(target: string, changes: PropertyChanges, creates: boolean): Promise<string | null>;
  /** Every note under `folder`, subfolders included, for a change that rewrites many. */
  loadAll(folder: string): Promise<readonly ListNote[] | null>;
}

/** How long a page waits for a folder's notes before it draws what it has. */
export const SETTLE_AFTER = 1500;

/** How long after each failed or empty incomplete read the page asks again; after the last, it says it couldn't load. */
export const RETRY_AFTER: readonly number[] = [1000, 3000, 10_000];

/** Whether a read holds anything of this folder's own: a complete read, or at least one note under it. */
function holdsAny(read: FolderRead, folder: string): boolean {
  if (holdsFolder({ notes: read.notes, complete: read.complete, missing: read.missing }, folder)) return true;
  const under = folder === "" ? "" : `${folder}/`;
  return read.notes.some((note) => note.path.startsWith(under));
}

type Value = string | readonly string[] | null;
export type PropertyChanges = readonly (readonly [string, Value])[];
type Chosen = Map<string, Value>;

function overlay(notes: readonly ListNote[], chosen: Chosen, now: number): readonly ListNote[] {
  if (chosen.size === 0) return notes;
  const byPath = new Map(notes.map((note) => [note.path, note]));
  for (const [id, value] of chosen) {
    const [path, key] = id.split("\n");
    const note = byPath.get(path);
    if (note === undefined) {
      // A note being created: drawn with the one property it will hold.
      if (value !== null) byPath.set(path, { path, updatedAt: now, properties: { [key]: value } });
      continue;
    }
    const properties: Record<string, PropertyValue> = { ...note.properties };
    if (value === null) delete properties[key];
    else properties[key] = value as PropertyValue;
    byPath.set(path, { ...note, properties });
  }
  return [...byPath.values()];
}

/** Drop every choice the device's copy now agrees with. */
function settle(notes: readonly ListNote[], chosen: Chosen): void {
  const byPath = new Map(notes.map((note) => [note.path, note]));
  for (const [id, value] of [...chosen]) {
    const [path, key] = id.split("\n");
    const have = byPath.get(path)?.properties[key];
    const same = Array.isArray(value)
      ? Array.isArray(have) && have.length === value.length && have.every((item, i) => item === value[i])
      : have === value;
    if ((value === null && have === undefined) || same) chosen.delete(id);
  }
}

export function useFolderNotes(host: FolderPageHost | undefined, folder: string, supplied?: readonly ListNote[]): FolderNotes {
  const source = host?.source;
  const scope = folder;
  const skipRead = supplied !== undefined;
  const provided = useMemo(() => supplied && { notes: supplied, complete: true }, [supplied]);
  /*
    Each read is filed under the folder it was for, and a folder with no read
    of its own yet draws what `pageCache` already holds for it: a page that
    was open before, or one its row preloaded. So a folder page arrives whole
    and a way back draws at once (owner, 2026-10-16: "the app flickers a lot").
  */
  const [loadedFor, setLoaded] = useState<{ folder: string; source: FolderListSource | undefined; read: FolderRead } | null>(null);
  const [frontFor, setFront] = useState<{ folder: string; source: FolderListSource | undefined; notes: readonly ListNote[] } | null>(null);
  const loaded: FolderRead | null = provided ?? (
    loadedFor !== null && loadedFor.folder === scope && loadedFor.source === source
      ? loadedFor.read
      : (cachedFolder(source, scope) ?? null));
  const front = skipRead ? null :
    frontFor !== null && frontFor.folder === scope && frontFor.source === source
      ? frontFor.notes
      : (cachedFront(source, scope) ?? null);
  const [chosen, setChosen] = useState<Chosen>(() => new Map());
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(0);
  const alive = useRef(true);
  const [failedFor, setFailed] = useState<{ folder: string; source: FolderListSource | undefined } | null>(null);
  const failed = failedFor !== null && failedFor.folder === scope && failedFor.source === source;
  // Bumped by `retry`, which reads the folder again from the first attempt.
  const [round, setRound] = useState(0);
  const browserCopy = useBrowserCopy();
  const [staleFor, setStale] = useState<{ folder: string; source: FolderListSource | undefined } | null>(null);
  const stale = staleFor !== null && staleFor.folder === scope && staleFor.source === source;
  const about = `${scope}/${ABOUT_NOTE}`;
  const isSaved = () => browserCopy && (folderIsSaved(source, scope) || bodyIsSaved(source, about));
  const saved = useSyncExternalStore(subscribePageCache, isSaved, isSaved);

  useEffect(() => {
    alive.current = true;
    setProblem(null);
    if (skipRead) {
      setChosen(new Map());
      return () => { alive.current = false; };
    }
    if (source === undefined) return;
    let current = true;
    /*
      The description under the title arrived a second after the page
      (owner, 2026-10-11): it waited on every note of the folder's parent,
      bodies and all, when it is one note read by name.
    */
    if (scope !== "" && source.loadFront !== undefined && !(rowsAreProjects(scope) && source.queryNotes)) {
      void readFronts(source, [scope])
        .then(() => {
          const notes = cachedFront(source, scope);
          if (current && notes !== undefined) setFront({ folder: scope, source, notes });
        })
        .catch(() => {});
    }
    /*
      A read that failed, or answered none of this folder's notes without being complete, is not a list: drawn, it
      read as "0 active" on the Projects page (SUPA-312, 2026-12-23). What was drawn stays, the read is asked again
      (`RETRY_AFTER`), and only after the last try does the page say it couldn't load. A refusal is final and takes
      the drawn list away, so a reader who lost access never keeps seeing it.
      A read holding some of this folder's notes but not all of them is drawn by a plain List, under "still
      fetching", but never replaces a complete list already drawn, and is asked again too: a Board or the Projects
      List counts only a complete read, so never "2 active" for a folder of 5 (Torvalds, 2026-12-23, brief step 3).
    */
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    let request = 0;
    let shown: FolderRead | undefined = cachedFolder(source, scope);
    // A complete list already drawn stays drawn; only a page with no complete list says it couldn't load.
    const giveUp = () => {
      if (current && (shown === undefined || !holdsFolder(shown, scope))) setFailed({ folder: scope, source });
    };
    const again = () => {
      if (!current) return;
      setStale({ folder: scope, source });
      if (attempt >= RETRY_AFTER.length) return giveUp();
      timer = setTimeout(() => read(true), RETRY_AFTER[attempt]);
      attempt += 1;
    };
    const read = (fresh: boolean) => {
      clearTimeout(timer);
      const mine = ++request;
      void readFolder(source, scope, fresh)
        .then((result) => {
          if (!current || mine !== request) return;
          if (!holdsAny(result, scope)) return again();
          if (!holdsFolder(result, scope)) {
            // Part of the folder: kept out when a complete list is drawn, and asked again until the rest lands.
            if (shown === undefined || !holdsFolder(shown, scope)) {
              shown = result;
              setLoaded({ folder: scope, source, read: result });
            }
            return again();
          }
          attempt = 0;
          shown = result;
          setFailed(null);
          setStale(null);
          setLoaded({ folder: scope, source, read: result });
          if (!browserCopy) return;
          keepOpenedPage(source, scope);
          // The listing came without the about's words: ask for them, and say so if they can't be read either.
          if (!bodyIsSaved(source, about)) return;
          void readAbout(source, about, true).then(() => {
            if (current && bodyIsSaved(source, about)) setStale({ folder: scope, source });
          });
        })
        .catch((error: unknown) => {
          // What was kept is already gone, whether or not this page is still open (`pageCacheForget.ts` `orForget`).
          if (!current || mine !== request) return;
          if (isServerRefusal(error) || (error instanceof Error && error.message === "folder_query_refused")) {
            shown = undefined;
            setLoaded({ folder: scope, source, read: { notes: [], complete: false } });
            return giveUp();
          }
          again();
        });
    };
    setFailed(null);
    // Try again keeps what the page says until the read answers.
    if (round === 0) setStale(null);
    if (browserCopy && shown === undefined) {
      void drawSavedPage(source, scope).then(() => {
        if (!current || shown !== undefined) return;
        shown = cachedFolder(source, scope);
        // Drawn now, whatever else is on its way.
        if (shown !== undefined) setFailed(null);
      });
    }
    read(round > 0);
    const stop = source.subscribe?.(() => {
      attempt = 0;
      read(true);
    });
    return () => {
      current = false;
      alive.current = false;
      clearTimeout(timer);
      stop?.();
    };
  }, [source, scope, round, skipRead, browserCopy, about]);

  // What lands after the notes (sheets, words, outside projects) belongs in the copy too.
  useEffect(() => {
    if (!browserCopy || source === undefined || loadedFor?.source !== source || loadedFor.folder !== scope) return;
    if (!holdsFolder(loadedFor.read, scope)) return;
    return subscribePageCache(() => keepOpenedPage(source, scope));
  }, [browserCopy, source, scope, loadedFor]);

  // A project folder is drawn from its statuses, so its notes are fetched now
  // rather than whenever this device's background sync gets to them.
  useEffect(() => {
    if (isProjectsFolder(folder) && !(rowsAreProjects(folder) && source?.queryNotes)) source?.freshen?.(folder);
  }, [source, folder]);

  useEffect(() => {
    if (loaded === null || chosen.size === 0) return;
    const next = new Map(chosen);
    settle(loaded.notes, next);
    if (next.size !== chosen.size) setChosen(next);
  }, [loaded, chosen]);

  const setProperty = source?.setProperty;
  const setProperties = source?.setProperties;
  const chooseMany = useCallback(
    async (target: string, changes: PropertyChanges, creates: boolean): Promise<string | null> => {
      if (setProperty === undefined) return "You can read this folder but not change it.";
      if (saved) return "This is a cached copy. You can change it once the current page loads.";
      const ids = changes.map(([key]) => `${target}\n${key}`);
      setProblem(null);
      setChosen((current) => {
        const next = new Map(current);
        changes.forEach(([key, value]) => next.set(`${target}\n${key}`, value));
        return next;
      });
      setPending((count) => count + 1);
      const displayed = !creates && loaded?.directoryOnly ? loaded.notes.find(note => note.path === target && note.noteId) : undefined;
      const options = creates ? { create: true } : displayed ? { noteId: displayed.noteId } : undefined;
      const write =
        changes.length === 1 && !Array.isArray(changes[0][1])
          ? setProperty(target, changes[0][0], changes[0][1] as string | null, options)
          : setProperties === undefined
            ? Promise.resolve("This folder’s statuses can’t be changed from here.")
            : setProperties(target, changes, options);
      const answer = await write.catch(() => "That change could not be saved.");
      if (alive.current) setPending((count) => Math.max(0, count - 1));
      if (answer !== null && alive.current) {
        setChosen((current) => {
          const next = new Map(current);
          ids.forEach((id) => next.delete(id));
          return next;
        });
        setProblem(answer);
      }
      return answer;
    },
    [setProperty, setProperties, saved, loaded],
  );
  const choose = useCallback(
    (target: string, key: string, value: string | null, creates: boolean) => chooseMany(target, [[key, value]], creates),
    [chooseMany],
  );
  const loadAll = useCallback(
    async (under: string): Promise<readonly ListNote[] | null> => {
      if (source === undefined) return null;
      const result = await source.load(under, true).catch(() => null);
      return result?.notes ?? null;
    },
    [source],
  );

  const notes = useMemo(
    () => (loaded === null ? null : overlay(loaded.notes, chosen, Date.now())),
    [loaded, chosen],
  );
  const complete = useMemo(
    () => loaded !== null && holdsFolder({ notes: loaded.notes, complete: loaded.complete, missing: loaded.missing }, folder),
    [loaded, folder],
  );
  // Settled only on a complete read of this folder: a Board or the Projects List never counts a partial or failed one.
  const settled = complete;
  const retry = useCallback(() => setRound((count) => count + 1), []);
  return {
    notes,
    directoryOnly: loaded?.directoryOnly,
    front,
    complete,
    settled,
    failed,
    retry,
    saved,
    stale,
    round,
    canEdit: setProperty !== undefined && !saved,
    problem,
    saving: pending > 0,
    choose,
    chooseMany,
    loadAll,
  };
}

export { holdsFolder } from "./pageCache";
