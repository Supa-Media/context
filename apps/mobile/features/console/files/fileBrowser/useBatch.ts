/**
 * The multi-selection, run as one operation.
 *
 * Part of `useFileBrowser`, moved out of that file verbatim. The facade calls
 * each part in the order the code used to run, so every hook is still called
 * in the same order with the same dependency lists; what a part reads from an
 * earlier one arrives in `deps`, and is the same value the code closed over
 * before.
 */
/* eslint-disable react-hooks/exhaustive-deps -- Every dependency list in this
   file was moved unchanged from `useFileBrowser.ts`, where the rule accepted
   it. What it reports here is refs, state setters and `dispatch` that now
   arrive through `deps` instead of from a `useRef`, `useState` or `useReducer`
   in the same function, so the rule can no longer see they are stable. */
import { useCallback } from "react";
import { toFileError } from "../browser";
import { baseName, describeMoveProblem, moveTargetFor, parentPath, restoreTargetFor } from "../paths";
import { canDrop as planDrop } from "../dnd";
import { findEntry, namesIn } from "../tree";
import { announceDid } from "../../map/live/announce";
import { countOf, folderLabel } from "./copy";
import { moveToFreeName } from "./moveToFreeName";
import { cloudWorkspace, type BatchStep, type FileBrowserOptions } from "./types";
import type { QueuedOp } from "../../../offline/offlineNotes/contract";
import type { PendingWrite } from "../../../offline/outbox";
import type { BrowserStateValues } from "./useBrowserState";
import type { CreateAndMoveValues } from "./useCreateAndMove";
import type { FileActionsValues } from "./useFileActions";
import type { OfflineQueueValues } from "./useOfflineQueue";
import type { QueuedOpsValues } from "./useQueuedOps";
import type { RowCommandsValues } from "./useRowCommands";
import type { RunOperationValues } from "./useRunOperation";
import type { UnsavedWordsValues } from "./useUnsavedWords";
import type { LeavingValues } from "./useLeaving";
import type { ArchiveHow, OpeningNoticeValues } from "./useOpeningNotice";
import { slideAway } from "../crossedOut";

type BatchDeps =
  & { options: FileBrowserOptions }
  & Pick<
    FileActionsValues,
    | "archiveEntry"
    | "copyEntry"
    | "moveEntry"
    | "restoreTrashEntry"
    | "trashEntry"
    | "workspaceId"
  >
  & Pick<BrowserStateValues, "autosave" | "dispatch" | "drawRemoval" | "selectedPathRef" | "setNotice" | "setSelectedPath">
  & Pick<OfflineQueueValues, "listings" | "offlineRef">
  & Pick<RunOperationValues, "run">
  & Pick<UnsavedWordsValues, "queueWords">
  & Pick<QueuedOpsValues, "deviceEtag" | "isFolderPath" | "queuedToast" | "viaQueue">
  & Pick<CreateAndMoveValues, "drawMove" | "move" | "moveResult">
  & Pick<RowCommandsValues, "archive" | "copyTo" | "destroy" | "dropBlank" | "firstSave">
  & Pick<LeavingValues, "leave" | "reopen">
  & Pick<OpeningNoticeValues, "archiveItems" | "isOffline" | "whenAllowed">;

/** One item of a batch, as the offline queue takes it. */
type QueuedStep = { kind: "move"; from: string; to: string } | { kind: "trash" | "archive"; path: string };

export function useBatch(deps: BatchDeps) {
  const {
    archive, archiveEntry, archiveItems, autosave, isOffline, whenAllowed, deviceEtag, isFolderPath, queuedToast, copyEntry, copyTo, destroy, dispatch, drawMove, drawRemoval, dropBlank, firstSave, leave, listings, move,
    moveEntry, moveResult, offlineRef, queueWords, reopen, restoreTrashEntry, run, selectedPathRef, setNotice,
    setSelectedPath, trashEntry, viaQueue, workspaceId,
  } = deps;
  const cloudId = cloudWorkspace(deps.options);

  /* ------------------------------------------------------------------ */
  /*                    the multi-selection, as one operation             */
  /* ------------------------------------------------------------------ */

  /** Close the open note if it is one of `paths`, or inside one of them. */
  const closeIfWithin = useCallback((paths: readonly string[]) => {
    const open = selectedPathRef.current;
    if (open === null) return;
    if (!paths.some((path) => open === path || open.startsWith(`${path}/`))) return;
    setSelectedPath(null);
    dispatch({ type: "closed" });
  }, []);

  /**
   * A batch that touches anything the offline queue has to carry goes into
   * the queue whole: always offline, and online when one of the picked items
   * is not in the bucket at that name yet (`viaQueue`). Owner, 2026-11-09:
   * "every action works offline", the multi-selection included.
   *
   * All or nothing, like every batch: each item is queued as its single
   * action would be (a note with the version this device holds, a folder
   * whole), and if the queue refuses one, the ones already queued are taken
   * back and the refusal is said. Then one toast for the lot, whose Undo
   * takes them all back while none has gone.
   */
  const queueMany = useCallback(
    (steps: readonly QueuedStep[], message: string): void => {
      autosave.flush();
      void (async () => {
        const offline = offlineRef.current;
        const undos: (() => boolean)[] = [];
        const takeBack = () => {
          let all = true;
          for (const undo of [...undos].reverse()) all = undo() && all;
          return all;
        };
        for (const step of steps) {
          const at = step.kind === "move" ? step.from : step.path;
          queueWords(at);
          const folder = isFolderPath(at);
          const etag = folder ? null : await deviceEtag(at);
          const queued: QueuedOp & { dropped?: PendingWrite } =
            step.kind === "move"
              ? folder
                ? offline.queueFolderMove({ from: step.from, to: step.to })
                : offline.queueMove({ from: step.from, to: step.to, etag })
              : folder
                ? offline.queueFolderRemoval({ kind: step.kind, path: step.path })
                : offline.queueRemoval({ kind: step.kind, path: step.path, etag });
          if (!queued.ok) {
            takeBack();
            const name = folderLabel(baseName(at));
            setNotice(
              !folder && etag === null
                ? `You're offline, and ${name} isn't on this device. Nothing was changed.`
                : `${name} has a change waiting to sync. Nothing was changed.`,
            );
            return;
          }
          const dropped = queued.dropped;
          if (dropped !== undefined) {
            // A note made here and never sent: its undo is putting the create back.
            undos.push(() => {
              offlineRef.current.restoreCreate(dropped);
              return true;
            });
          } else if (queued.undo !== undefined) {
            undos.push(queued.undo);
          }
        }
        const trashing = steps.flatMap((step) => (step.kind === "trash" ? [step.path] : []));
        if (trashing.length > 0) {
          const open = leave(trashing);
          const waits = offlineRef.current.reachability === "offline";
          const count = countOf(trashing.length);
          queuedToast(waits ? `Will move ${count} to trash when online` : `Moved ${count} to trash`, takeBack, () => {
            if (open !== null) reopen(open);
          }, waits ? "offline" : "trash");
          return;
        }
        closeIfWithin(steps.flatMap((step) => (step.kind === "move" ? [] : [step.path])));
        queuedToast(`${message} Waiting to sync.`, takeBack);
      })();
    },
    [closeIfWithin, deviceEtag, isFolderPath, leave, queuedToast, reopen],
  );

  /**
   * One `run` for a batch of single-path steps. See `moveMany` in
   * `browser.ts` for why this is not a loop over the single-path methods.
   *
   * Each step does its one server call and hands back what it touched and how
   * to invert it. The steps go in order, and the first failure stops the
   * batch:
   *
   *  - **Nothing went** — the failure is thrown on, and `run` treats it like
   *    any single operation that failed, `revert` included.
   *  - **Some went** — that is not a failure, and reporting it as one would
   *    invite a retry of the ones that already moved. It is a notice that says
   *    how many went and why the next did not, and no Undo: a half-done batch
   *    is exactly what `run` reserves the notice for, and an undo offered for
   *    the part of it that happened reads as an undo of the whole. The rows
   *    drawn for the steps that never ran are put back here, because `run`
   *    only reverts a thrown failure.
   */
  const runBatch = useCallback(
    (
      steps: readonly BatchStep[],
      words: {
        done: (count: number) => string;
        undone: (count: number) => string;
        icon?: "trash";
      },
      options: {
        drawn?: readonly (() => void)[];
        /** What each step's row does once that step is through, for rows taken off the tree. */
        landed?: readonly (() => void)[];
        /** Folders whose subtree is stale once the batch lands — see `moveResult`. */
        cascadeFrom?: readonly string[];
        /** The same, for the Undo: the folders as they are once moved back. */
        undoCascadeFrom?: readonly string[];
        /** The batch moved things: its Undo is asked about where it would let somebody new open one. */
        moves?: boolean;
      } = {},
    ) => {
      const drawn = options.drawn ?? [];
      const revertFrom = (index: number) => {
        for (const revert of drawn.slice(index).reverse()) revert();
      };
      void run(
        async () => {
          const touched: string[] = [];
          const inverses: (() => Promise<unknown>)[] = [];
          const back: { from: string; to: string }[] = [];
          const settled = () => ({ touched });
          for (const [index, step] of steps.entries()) {
            try {
              const done = await step.work();
              touched.push(...done.touched);
              inverses.push(done.undo);
              if (options.moves === true) back.push({ from: done.touched[1]!, to: done.touched[0]! });
              options.landed?.[index]!();
            } catch (error) {
              if (step.removing !== undefined && toFileError(error).code === "FILE_NOT_FOUND") {
                // Gone already. Its folder is listed again, so a row that is somehow still there comes back.
                touched.push(step.removing);
                options.landed?.[index]!();
                continue;
              }
              if (index === 0) throw error;
              revertFrom(index);
              return {
                ...settled(),
                // Nothing went when the ones before it had already gone.
                problem: inverses.length === 0
                  ? `${step.name}: ${toFileError(error).message}`
                  : `${words.done(inverses.length).replace(/\.?$/, ".")} ${step.name} did not: ${toFileError(error).message}`,
                ...(options.cascadeFrom === undefined
                  ? {}
                  : { cascadeFrom: options.cascadeFrom.slice(0, index) }),
              };
            }
          }
          if (inverses.length === 0) return settled();
          return {
            ...settled(),
            message: words.done(inverses.length),
            ...(words.icon === undefined ? {} : { icon: words.icon }),
            ...(options.cascadeFrom === undefined ? {} : { cascadeFrom: options.cascadeFrom }),
            undo: () => {
              void whenAllowed("move", back, () => run(async () => {
                // Last first, so a batch whose steps depend on one another —
                // a later one landing where an earlier one left — unwinds in
                // the order that makes each inverse valid.
                for (const inverse of [...inverses].reverse()) await inverse();
                return {
                  touched,
                  message: words.undone(inverses.length),
                  ...(options.undoCascadeFrom === undefined
                    ? {}
                    : { cascadeFrom: options.undoCascadeFrom }),
                };
              }), { undo: true });
            },
          };
        },
        () => revertFrom(0),
      );
    },
    [run, whenAllowed],
  );

  const moveMany = useCallback(
    (picked: readonly string[], destinationFolder: string) => {
      // What is already in the destination stays put — a batch from two
      // folders into one of them is a move of the rest, not a refusal. All of
      // it already there falls through to the single move's own refusal.
      const elsewhere = picked.filter((path) => parentPath(path) !== destinationFolder);
      const paths = elsewhere.length === 0 ? picked : elsewhere;
      if (paths.length === 1) return move(paths[0]!, destinationFolder);
      if (paths.length === 0) return;
      // `dnd.ts`'s rules, which are already the multi-path ones: all or
      // nothing, and two picked `notes.md` cannot both land in one folder.
      const plan = planDrop(
        { paths, readOnly: paths.some((path) => findEntry(listings, path)?.readOnly === true) },
        { kind: "folder", path: destinationFolder },
        [],
        listings,
      );
      if (!plan.ok) return setNotice(plan.reason);
      void whenAllowed("move", plan.moves, () => {
        if (paths.some(viaQueue)) {
          return queueMany(
            plan.moves.map((step) => ({ kind: "move", from: step.from, to: step.to })),
            `Moved ${countOf(plan.moves.length)} to ${folderLabel(destinationFolder)}.`,
          );
        }
        // Verdicts before drawings — see `moveResult`.
        const results = plan.moves.map((step) => moveResult(step.from, step.to));
        const drawn = plan.moves.map((step) => drawMove(step.from, step.to));
        const where = folderLabel(destinationFolder);
        runBatch(
          plan.moves.map((step) => ({
            name: folderLabel(baseName(step.from)),
            work: async () => {
              const to = await moveToFreeName(step.to, (at) => moveEntry({ workspaceId: workspaceId!, from: step.from, to: at }));
              announceDid(cloudId, { kind: "move", from: step.from, to });
              return {
                touched: [step.from, to],
                undo: () => moveEntry({ workspaceId: workspaceId!, from: to, to: step.from }),
              };
            },
          })),
          {
            done: (count) => `Moved ${countOf(count)} to ${where}.`,
            undone: (count) => `Moved ${countOf(count)} back.`,
          },
          {
            moves: true,
            drawn,
            cascadeFrom: results.flatMap((result) =>
              result.cascadeFrom === undefined ? [] : [result.cascadeFrom],
            ),
            // A folder moved back carries its subtree back under the other
            // folder's rules, exactly as it did on the way out.
            undoCascadeFrom: results.flatMap((result) =>
              result.cascadeFrom === undefined ? [] : [result.touched[0]!],
            ),
          },
        );
      });
    },
    [drawMove, listings, move, moveEntry, moveResult, queueMany, runBatch, viaQueue, whenAllowed, workspaceId],
  );

  const copyManyTo = useCallback(
    (paths: readonly string[], destinationFolder: string) => {
      if (paths.length === 1) return copyTo(paths[0]!, destinationFolder);
      if (paths.length === 0) return;
      // Copies take the next free "… copy" name rather than refusing a
      // collision, and `dnd.ts` plans those names across the whole batch.
      const plan = planDrop(
        { paths, readOnly: paths.some((path) => findEntry(listings, path)?.readOnly === true) },
        { kind: "folder", path: destinationFolder },
        ["copy"],
        listings,
      );
      if (!plan.ok) return setNotice(plan.reason);
      const where = folderLabel(destinationFolder);
      const make = () => runBatch(
        plan.moves.map((step) => ({
          name: folderLabel(baseName(step.from)),
          work: async () => {
            await copyEntry({ workspaceId: workspaceId!, from: step.from, to: step.to });
            return {
              touched: [step.to],
              // A copy's inverse is putting the copy in the trash, which is
              // itself recoverable — the same way the single path is undone.
              undo: () => trashEntry({ workspaceId: workspaceId!, path: step.to }),
            };
          },
        })),
        {
          done: (count) => `Copied ${countOf(count)} to ${where}.`,
          undone: (count) =>
            count === 1 ? "Moved the copy to trash." : `Moved the ${count} copies to trash.`,
        },
      );
      // Copies need a connection, and `run` says so without one: nothing to ask first.
      if (isOffline()) return make();
      void whenAllowed("copy", plan.moves, make);
    },
    [copyEntry, copyTo, isOffline, listings, runBatch, trashEntry, whenAllowed, workspaceId],
  );

  const archiveManyNow = useCallback(
    (picked: readonly string[]) => {
      slideAway(picked);
      const paths = picked.filter((path) => viaQueue(path) || !dropBlank(path, () => closeIfWithin([path])));
      if (paths.length === 0) return;
      if (paths.some(viaQueue)) {
        return queueMany(paths.map((path) => ({ kind: "archive", path })), `Archived ${countOf(paths.length)}.`);
      }
      const saves = paths.map(firstSave);
      const rows = paths.map(drawRemoval);
      runBatch(
        paths.map((path, index) => ({
          name: folderLabel(baseName(path)),
          removing: path,
          work: async () => {
            await saves[index]!();
            const result = await archiveEntry({ workspaceId: workspaceId!, path });
            return {
              touched: [path, result.to],
              undo: () => moveToFreeName(path, (to) => moveEntry({ workspaceId: workspaceId!, from: result.to, to })),
            };
          },
        })),
        {
          done: (count) => `Archived ${countOf(count)}.`,
          undone: (count) => `Restored ${countOf(count)}.`,
        },
        { moves: true, drawn: rows.map((row) => row.refused), landed: rows.map((row) => row.landed) },
      );
      closeIfWithin(paths);
    },
    [archiveEntry, closeIfWithin, drawRemoval, dropBlank, firstSave, moveEntry, queueMany, runBatch, viaQueue, workspaceId],
  );

  /** `told`: what the archive dialog has already said about who will newly be able to open them. */
  const archiveMany = useCallback(
    (paths: readonly string[], how: ArchiveHow = {}) => {
      if (paths.length === 1) return archive(paths[0]!, how);
      if (paths.length === 0) return;
      void whenAllowed("archive", archiveItems(paths), () => archiveManyNow(paths), how);
    },
    [archive, archiveItems, archiveManyNow, whenAllowed],
  );

  const restoreMany = useCallback(
    (paths: readonly string[]) => {
      const steps = paths.flatMap((path) => {
        const original = restoreTargetFor(path);
        return original === null ? [] : [{ from: path, to: original }];
      });
      // All or nothing, like every batch: a path with nowhere to go back to is
      // not quietly left in the archive while the rest leave it.
      if (steps.length !== paths.length || steps.length === 0) return;
      if (steps.length === 1) return move(steps[0]!.from, parentPath(steps[0]!.to));
      /*
        Each one named against the folder it is going back to, grown as the
        plan is built: two archived `plan.md`s from the same folder both go
        home, the second as `plan-2.md`, and a move never overwrites.
      */
      const taken = new Map<string, Set<string>>();
      for (const step of steps) {
        const folder = parentPath(step.to);
        const names = taken.get(folder) ?? new Set(namesIn(listings, folder));
        const problem = describeMoveProblem(step.from, folder);
        if (problem !== null) return setNotice(`${folderLabel(baseName(step.from))}: ${problem}`);
        step.to = moveTargetFor(step.to, folder, names);
        names.add(baseName(step.to));
        taken.set(folder, names);
      }
      void whenAllowed("move", steps, () => {
        if (paths.some(viaQueue)) {
          return queueMany(
            steps.map((step) => ({ kind: "move", from: step.from, to: step.to })),
            `Restored ${countOf(steps.length)}.`,
          );
        }
        const results = steps.map((step) => moveResult(step.from, step.to));
        const drawn = steps.map((step) => drawMove(step.from, step.to));
        runBatch(
          steps.map((step) => ({
            name: folderLabel(baseName(step.from)),
            work: async () => {
              const to = await moveToFreeName(step.to, (at) => moveEntry({ workspaceId: workspaceId!, from: step.from, to: at }));
              return {
                touched: [step.from, to],
                undo: () => moveEntry({ workspaceId: workspaceId!, from: to, to: step.from }),
              };
            },
          })),
          {
            done: (count) => `Restored ${countOf(count)}.`,
            undone: (count) => `Archived ${countOf(count)} again.`,
          },
          {
            moves: true,
            drawn,
            cascadeFrom: results.flatMap((result) =>
              result.cascadeFrom === undefined ? [] : [result.cascadeFrom],
            ),
            // A folder moved back carries its subtree back under the other
            // folder's rules, exactly as it did on the way out.
            undoCascadeFrom: results.flatMap((result) =>
              result.cascadeFrom === undefined ? [] : [result.touched[0]!],
            ),
          },
        );
      });
    },
    [drawMove, listings, move, moveEntry, moveResult, queueMany, runBatch, viaQueue, whenAllowed, workspaceId],
  );

  const destroyMany = useCallback(
    (picked: readonly string[]) => {
      // A new note nobody wrote in has nothing to move: it is dropped, and the rest go.
      const paths = picked.length === 1 ? picked : picked.filter((path) => viaQueue(path) || !dropBlank(path, () => leave([path])));
      if (paths.length === 1) return destroy(paths[0]!);
      if (paths.length === 0) return;
      if (paths.some(viaQueue)) {
        return queueMany(paths.map((path) => ({ kind: "trash", path })), "");
      }
      /*
        The open note, picked or inside a picked folder, closes on the press as
        a single delete's does (`useLeaving`). Its own step refused, or Undo,
        opens it again where it was.
      */
      const saves = paths.map(firstSave);
      const open = leave(paths);
      const holding = open === null ? undefined : paths.find((path) => open === path || open.startsWith(`${path}/`));
      const rows = paths.map(drawRemoval);
      runBatch(
        paths.map((path, index) => ({
          name: folderLabel(baseName(path)),
          removing: path,
          work: async () => {
            await saves[index]!();
            const result = await trashEntry({ workspaceId: workspaceId!, path });
            return {
              touched: [path, result.to],
              undo: async () => {
                await restoreTrashEntry({ workspaceId: workspaceId!, from: result.to, to: path });
                if (path === holding) reopen(open!);
              },
            };
          },
        })),
        {
          done: (count) => `Moved ${countOf(count)} to trash`,
          icon: "trash",
          undone: (count) => `Restored ${countOf(count)}.`,
        },
        // The step holding the open note did not land: it never left.
        {
          drawn: paths.map((path, index) => () => {
            rows[index]!.refused();
            if (path === holding) reopen(open!);
          }),
          landed: rows.map((row) => row.landed),
        },
      );
    },
    [destroy, drawRemoval, dropBlank, firstSave, leave, queueMany, reopen, restoreTrashEntry, runBatch, trashEntry, viaQueue, workspaceId],
  );

  return { moveMany, copyManyTo, archiveMany, restoreMany, destroyMany };
}

export type BatchValues = ReturnType<typeof useBatch>;
