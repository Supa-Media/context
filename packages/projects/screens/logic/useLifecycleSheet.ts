/**
 * A project's `lifecycle.csv` for its panel: the nearest one read (`useNearestLifecycle`), and the changes a reader
 * may make to it, each read fresh and saved against what was read. What the panel last wrote is shown until the page's
 * own read catches up with it.
 */

import { errorWords, type FolderListSource, type NoInbox, type SheetHost } from "@context/sdk/folder";
import { useEffect, useMemo, useState } from "react";
import { approveStep, blockStep, lifecycleAt, lifecycleCandidates, parseLifecycle, skipStep, startLifecycle, unblockStep, type LifecycleStep } from "./lifecycle";
import { useNearestLifecycle } from "./useNearestLifecycle";

const MOVED = "The step has moved on. Open the project again to see where it is.";
const now = () => lifecycleAt(new Date());

/** What a reader with a name here may do to a step. Skip and Blocked answer true once saved, so the reason box can close. */
export interface StepActions {
  readonly onSkip: (step: LifecycleStep, reason: string) => Promise<boolean>;
  readonly onBlock: (step: LifecycleStep, reason: string) => Promise<boolean>;
  readonly onUnblock: (step: LifecycleStep) => void;
}

export interface LifecycleSheet {
  readonly steps: readonly LifecycleStep[];
  /** The file the steps are from. */
  readonly path: string;
  /** The project's own file, whether or not it is there yet. */
  readonly own: string;
  /** Names the open steps wait on that reach no inbox. */
  readonly noInbox: readonly NoInbox[];
  readonly problem: string | null;
  readonly onApprove: (step: LifecycleStep, approver: string) => void;
  /** Absent for a reader with no name here. */
  readonly changes?: StepActions & { readonly onStart: () => void };
}

/** Null with no host, or no place to look. */
export function useLifecycleSheet(host: SheetHost | undefined, source: FolderListSource | undefined, project: string, kind: "folder" | "note"): LifecycleSheet | null {
  const candidates = useMemo(() => (host === undefined ? null : lifecycleCandidates(project, kind)), [host, project, kind]);
  const nearest = useNearestLifecycle(source, candidates);
  const [wrote, setWrote] = useState<{ text: string; over: { path: string; text: string | null } } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const own = candidates?.[0] ?? "";
  const read = nearest?.body.kind === "text" ? nearest.body.text : null;
  const ours = wrote !== null && nearest !== null && wrote.over.path === nearest.path && wrote.over.text === read;
  const text = ours ? wrote.text : read;
  const steps = useMemo(() => (text === null ? [] : parseLifecycle(text)), [text]);
  const noInbox = useNoInbox(host, nearest?.path === own ? own : null, text);
  if (host === undefined || candidates === null || nearest === null) return null;

  const path = ours ? own : nearest.path;
  const remember = (saved: string) => setWrote({ text: saved, over: { path: nearest.path, text: read } });
  /** One change to the project's own copy; `edit` answers null where the step has moved on. */
  const change = async (edit: (text: string) => string | null, failed: string, moved = MOVED) => {
    setProblem(null);
    try {
      const note = await host.io.read(own);
      const next = edit(note.text);
      if (next === null) {
        setProblem(moved);
        return false;
      }
      await host.io.write(own, next, note.etag);
      remember(next);
      return true;
    } catch (error) {
      setProblem(`${failed}: ${errorWords(error, "the file did not save")}`);
      return false;
    }
  };
  /** The folder's steps copied into the project's own file, never over one made meanwhile. */
  const start = async () => {
    setProblem(null);
    if (path === own || text === null) return;
    const copy = startLifecycle(text);
    if (copy === null) {
      setProblem(`${path} holds no steps to start from.`);
      return;
    }
    try {
      const there = await host.io.read(own).then(
        (note) => note.text.trim() !== "",
        () => false,
      );
      if (there) {
        setProblem("This project has its own lifecycle now. Open it again to see it.");
        return;
      }
      await host.io.write(own, copy);
      remember(copy);
    } catch (error) {
      setProblem(`Couldn't start the lifecycle: ${errorWords(error, "the file did not save")}`);
    }
  };

  const by = host.me[0] ?? "";
  return {
    steps,
    path,
    own,
    noInbox,
    problem,
    onApprove: (step, approver) => void change((was) => approveStep(was, step.id, approver, now()), "Couldn't approve", "Already approved, or the step has moved on."),
    ...(by === ""
      ? {}
      : {
          changes: {
            onStart: () => void start(),
            onSkip: (step, reason) => change((was) => skipStep(was, step.id, by, reason, now()), "Couldn't skip"),
            onBlock: (step, reason) => change((was) => blockStep(was, step.id, reason), "Couldn't mark it blocked"),
            onUnblock: (step) => void change((was) => unblockStep(was, step.id), "Couldn't unblock"),
          },
        }),
  };
}

/**
 * The names with no inbox in the project's own sheet, asked again when its text changes (a save may name someone new).
 * Empty until answered and where it can't be asked: the warning is extra, so the panel never waits for it.
 */
function useNoInbox(host: SheetHost | undefined, path: string | null, text: string | null): readonly NoInbox[] {
  const [found, setFound] = useState<{ path: string; unknown: readonly NoInbox[] } | null>(null);
  const ask = host?.noInbox;
  useEffect(() => {
    if (ask === undefined || path === null) return;
    let live = true;
    void ask(path)
      .catch(() => null)
      .then((unknown) => {
        // A failed ask keeps what the last one said for this sheet.
        if (live && unknown !== null) setFound({ path, unknown });
      });
    return () => {
      live = false;
    };
  }, [ask, path, text]);
  return found === null || found.path !== path ? [] : found.unknown;
}
