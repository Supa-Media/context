/**
 * Asking before a copy, a move or an archive lets somebody new open something.
 *
 * One check of who that is, made on the server before anything is drawn or written, and one dialog. Nobody new: the
 * command goes on and nothing is said. Cancel: nothing happened. It would be refused: the refusal is said, and nobody is
 * asked. After a yes it is checked once more, and asked again if the people are not the ones the dialog named. Without
 * an answer (offline, or too slow) the dialog goes by what the listings show (`mayOpenWider`), and the server's own
 * checks still hold when the change is sent.
 *
 * Commands are checked beside each other, and the ones that need asking are asked one at a time, in the order they are
 * ready: a second command never answers the first (`waiting`). A check that takes a while says so (`checkingOpening`),
 * and after a yes the dialog stays, busy, until the second check is done.
 *
 * An Undo goes straight back where the same people could open it before the move, and is asked about otherwise.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useShareListNow } from "../shareDialog/useShareGrants";
import { archiveDestination } from "@context/shared/src/archiveMirror.cjs";
import { raceTimeout } from "../../storage/timeout";
import { archiveFolder } from "../jobIcons/folderJobs";
import { checkingLine, mayOpenWider, openingWords, staysPrivate, UNKNOWN_READERS } from "./openingNotice";
import type { Opening, OpeningCommand, OpeningItem, OpeningNotice } from "./openingNotice";
import type { FileBrowserOptions } from "./types";
import type { BrowserStateValues } from "./useBrowserState";
import type { FileActionsValues } from "./useFileActions";
import type { OfflineQueueValues } from "./useOfflineQueue";
import type { QueuedOpsValues } from "./useQueuedOps";

export const OPENING_TIMEOUT_MS = 6_000;
/** How long a check is quiet before it says what it is doing (UI guide, section 7). */
export const CHECKING_AFTER_MS = 1_000;
/** The server's own limit on one question. */
const MAX_ITEMS = 500;

/** What the person has been told already: exactly these people, or, without `seen`, that there is somebody. */
export interface Told {
  readonly seen?: string;
}
/** A dialog that stays open, busy, over its own command: closed by `settled`, and its Cancel is `signal`. */
interface Asker {
  readonly signal: AbortSignal;
  readonly settled: () => void;
}
interface How {
  readonly told?: Told;
  /** The dialog this was pressed in, until it is known whether to go on or to ask. */
  readonly asker?: Asker;
  /** These take an earlier move back. */
  readonly undo?: boolean;
}

/** What an archive would open: the sentence and what it says, null for nothing. */
export type ArchiveOpens = { readonly line: string; readonly told: Told } | "refused" | null;
/** What an archive dialog passes on with its yes. */
export type ArchiveHow = Pick<How, "told" | "asker">;

/** A command that has not been answered yet. `ask` shows its dialog, once the server has said it needs one. */
interface Question {
  readonly key: string;
  readonly answer: (yes: Opening | null) => void;
  ask: (() => void) | null;
}

/** One name for the places things leave, which is where their Undo puts them. */
const placesOf = (paths: readonly string[]) => [...paths].sort().join("\n");

type OpeningNoticeDeps =
  & { options: FileBrowserOptions }
  & Pick<FileActionsValues, "workspaceId" | "workspaceGenerationRef">
  & Pick<BrowserStateValues, "setNotice">
  & Pick<OfflineQueueValues, "listingsRef" | "offlineRef">
  & Pick<QueuedOpsValues, "isFolderPath">;

export function useOpeningNotice(deps: OpeningNoticeDeps) {
  const { options, workspaceId, workspaceGenerationRef, listingsRef, offlineRef, isFolderPath, setNotice } = deps;
  const ask = useShareListNow();
  const [openingNotice, setOpeningNotice] = useState<OpeningNotice | null>(null);
  /** Every command still being checked or asked about, oldest first, and the one whose dialog is up. */
  const waiting = useRef<Question[]>([]);
  const shown = useRef<Question | null>(null);
  /** Checks that have taken long enough to be mentioned. */
  const [checking, setChecking] = useState<readonly { readonly line: string }[]>([]);
  /** Who could open what has been moved, by where it was (`Opening.before`). */
  const befores = useRef(new Map<string, string>());
  const epoch = workspaceGenerationRef.current.epoch;

  const isOffline = useCallback(() => offlineRef.current.reachability === "offline", [offlineRef]);

  /** The server's answer, or null without one. */
  const answerOf = useCallback(
    async (command: OpeningCommand, items: readonly OpeningItem[], undo = false): Promise<Opening | null> => {
      // Everything in a workspace on this Mac is its owner's, wherever in it a note moves.
      if (options.device !== undefined) return { readers: null };
      const leaving = placesOf(items.map(({ from }) => from));
      const before = undo ? befores.current.get(placesOf(items.map(({ to }) => to))) : undefined;
      befores.current.delete(leaving);
      if (isOffline() || workspaceId === null || items.length > MAX_ITEMS) return null;
      const action = command === "duplicate" ? "copy" : command;
      const work = (async () =>
        await ask({
          workspaceId,
          path: items[0]!.from,
          opening: { action, items: items.map(({ from, to }) => (action === "archive" ? { from } : { from, to })), ...(before === undefined ? {} : { before }) },
        }))();
      const settled = await raceTimeout(work, {
        ms: OPENING_TIMEOUT_MS,
        schedule: (fn, ms) => setTimeout(fn, ms),
        cancel: (handle) => clearTimeout(handle),
      });
      const answer = settled.kind === "value" ? (settled.value?.opening ?? null) : null;
      if (answer?.before !== undefined && action !== "copy") befores.current.set(leaving, answer.before);
      return answer;
    },
    [ask, isOffline, options.device, workspaceId],
  );

  const openingFor = useCallback(
    async (command: OpeningCommand, items: readonly OpeningItem[], undo?: boolean): Promise<Opening> =>
      (await answerOf(command, items, undo)) ??
      { readers: mayOpenWider(listingsRef.current, command === "duplicate" ? "copy" : command, items) ? UNKNOWN_READERS : null },
    [answerOf, listingsRef],
  );

  /** Says that a check is running once it has taken a while; called, it is over. */
  const sayChecking = useCallback((items: readonly OpeningItem[]) => {
    const mine = { line: checkingLine(items.length) };
    const timer = setTimeout(() => setChecking((now) => [...now, mine]), CHECKING_AFTER_MS);
    return () => {
      clearTimeout(timer);
      setChecking((now) => (now.includes(mine) ? now.filter((one) => one !== mine) : now));
    };
  }, []);

  /** The next dialog, when none is up. */
  const askNext = useCallback(() => {
    if (shown.current !== null) return;
    const next = waiting.current.find(({ ask }) => ask !== null);
    if (next === undefined) return;
    shown.current = next;
    next.ask!();
  }, []);

  /** The answer to go on with: at once when nobody new can open anything, after the dialog's yes otherwise. Null: don't. */
  const confirmOpening = useCallback(
    (command: OpeningCommand, items: readonly OpeningItem[], how: How): Promise<Opening | null> => {
      const key = JSON.stringify([command, items]);
      // The same press again while it is being asked is the same question.
      if (waiting.current.some((one) => one.key === key)) return Promise.resolve(null);
      return new Promise<Opening | null>((resolve) => {
        let checked = () => {};
        const mine: Question = {
          key,
          ask: null,
          answer: (yes) => {
            if (!waiting.current.includes(mine)) return;
            waiting.current = waiting.current.filter((one) => one !== mine);
            checked();
            if (shown.current === mine) {
              shown.current = null;
              setOpeningNotice(null);
            }
            resolve(workspaceGenerationRef.current.epoch === epoch ? yes : null);
            askNext();
          },
        };
        waiting.current = [...waiting.current, mine];
        how.asker?.signal.addEventListener("abort", () => mine.answer(null));
        const check = (told: Told | undefined) => {
          // They were told there is somebody, and not who: nothing they were told can have changed.
          if (told !== undefined && told.seen === undefined) return mine.answer({ readers: null });
          // A dialog that is up says it itself.
          if (shown.current !== mine && how.asker === undefined) checked = sayChecking(items);
          void openingFor(command, items, how.undo).then((opening) => {
            const { readers, refused, seen } = opening;
            checked();
            if (!waiting.current.includes(mine)) return;
            if (refused !== undefined) {
              setNotice(refused);
              return mine.answer(null);
            }
            if (readers === null || workspaceGenerationRef.current.epoch !== epoch) return mine.answer(readers === null ? opening : null);
            if (told !== undefined && told.seen === seen) return mine.answer(opening);
            const notice = { ...openingWords(command, readers, items, isFolderPath), onCancel: () => mine.answer(null) };
            mine.ask = () => {
              how.asker?.settled();
              setOpeningNotice({
                ...notice,
                busy: null,
                onConfirm: () => {
                  setOpeningNotice({ ...notice, busy: checkingLine(items.length), onConfirm: () => {} });
                  check(seen === undefined ? {} : { seen });
                },
              });
            };
            if (shown.current === mine) mine.ask();
            else askNext();
          });
        };
        check(how.told);
      });
    },
    [askNext, epoch, isFolderPath, openingFor, sayChecking, setNotice, workspaceGenerationRef],
  );

  // A question about another workspace, or from a screen that is gone, is answered no.
  useEffect(() => {
    befores.current.clear();
    return () => {
      // None of them is asked on the way out.
      for (const one of waiting.current) one.ask = null;
      for (const one of waiting.current) one.answer(null);
    };
  }, [epoch]);

  /**
   * `go`, once it may. At once, in the same press, where nobody new could open anything, or where the command will
   * refuse by itself (nothing may be written here); a "no" answers false and `go` never runs.
   */
  const whenAllowed = useCallback(
    (command: OpeningCommand, items: readonly OpeningItem[], go: (opening?: Opening) => unknown, how: How = {}): Promise<boolean> => {
      const after = (opening?: Opening) => {
        how.asker?.settled();
        return Promise.resolve(go(opening)).then((done) => done !== false);
      };
      if (!options.canEdit || workspaceId === null || items.length === 0) return after();
      if (staysPrivate(listingsRef.current, items)) {
        // Its Undo may be a question, so who can open it now is found out beside it.
        const back = items.map(({ from, to }) => ({ from: to, to: from }));
        if (command !== "copy" && command !== "duplicate" && !staysPrivate(listingsRef.current, back)) void answerOf(command, items, how.undo);
        return after();
      }
      return confirmOpening(command, items, how).then((yes) => {
        if (yes !== null) return after(yes);
        how.asker?.settled();
        return false;
      });
    },
    [answerOf, confirmOpening, listingsRef, options.canEdit, workspaceId],
  );

  const archiveItems = useCallback(
    (paths: readonly string[]): OpeningItem[] => {
      const root = archiveFolder(listingsRef.current);
      return paths.map((from) => ({ from, to: archiveDestination(root, from) }));
    },
    [listingsRef],
  );

  /**
   * What the archive dialog adds: who will newly be able to open these, and what archiving is then told was said. Null for
   * nobody, at once where this device can tell. "refused": it can't be done, which has been said.
   */
  const archiveOpens = useCallback(
    (paths: readonly string[]): Promise<ArchiveOpens> | null => {
      const items = archiveItems(paths);
      if (items.length === 0 || staysPrivate(listingsRef.current, items)) return null;
      return openingFor("archive", items).then(({ readers, refused, seen }) => {
        if (refused !== undefined) {
          setNotice(refused);
          return "refused";
        }
        return readers === null ? null : { line: openingWords("archive", readers, items, isFolderPath).body, told: seen === undefined ? {} : { seen } };
      });
    },
    [archiveItems, isFolderPath, listingsRef, openingFor, setNotice],
  );

  /** For moves the console makes outside this hook: a task dragged into another. */
  const mayMove = useCallback((items: readonly OpeningItem[], how?: { undo?: boolean }) => whenAllowed("move", items, () => true, how), [whenAllowed]);

  /** What is being waited for, once it has taken a while and no dialog is up. */
  const checkingOpening = openingNotice === null ? (checking[0]?.line ?? null) : null;

  return { openingNotice, checkingOpening, whenAllowed, archiveItems, archiveOpens, mayMove, isOffline };
}

export type OpeningNoticeValues = ReturnType<typeof useOpeningNotice>;
