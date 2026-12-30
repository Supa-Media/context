import { useAction } from "convex/react";
import { api } from "@context/convex/_generated/api";
/**
 * Publish: the steps of `publishPlan.ts`, one after another, each a write an agent can make the same way: a note's
 * lines against what it said when it was read, a new note where there is none, a folder moved or put in the trash. It
 * stops at the first that fails and says how far it got; pressing Publish again goes on from there. A step whose answer
 * was lost on the way is found done, not failed. The draft it publishes is kept in `draft.ts`, so closing the app while
 * it runs loses nothing.
 */
import { noteHeading, noteProperties } from "../../../../mcp/src/lists.js";
import { isNotePath } from "@context/shared/src/fileKinds.cjs";
import type { Id } from "@context/convex/_generated/dataModel";
import { errorWords } from "../files/browser/errorWords";
import { toFileError } from "../files/browser/errors";
import { announceBucketWrite } from "../files/bucketWrites";
import { metricOf } from "../files/data/metrics";
import type { ListNote } from "../files/listBlock/model";
import { ABOUT_NOTE } from "../files/paths";
import { useReadNote } from "../files/useReadNote";
import { useMoveAndTrash } from "../files/useMoveAndTrash";
import { useWriteNote } from "../files/useWriteNote";
import { writePositionFields } from "../settings/organization/PositionNoteForm";
import { chartForConfigure, linksAfterSeats } from "../settings/organization/seatSettings";
import { readSeatData } from "../settings/organization/useSeatSettings";
import { orgDraft, orgDraftEra, setOrgDraft, useOrgDraft } from "./draft";
import { areaSaid, metricSaid, type OrgModel } from "./model";
import { EMPTY_NOTE, publishPlan, Refused, withLines, type PublishStep } from "./publishPlan";
import { counted } from "./readingWords";
import type { OrgData } from "./useOrgData";

interface ReadNote {
  /** Where it is now: the server follows a moved note, so this can be another path than the one asked for. */
  readonly path: string;
  readonly text: string;
  readonly etag: string;
}
/** The four calls a publish is made of. `read` answers null where there is no note; the rest throw what went wrong. */
export interface NoteIO {
  read(path: string): Promise<ReadNote | null>;
  /** Without an etag it is a new note, refused where one is. */
  write(path: string, text: string, etag?: string): Promise<unknown>;
  move(from: string, to: string): Promise<unknown>;
  trash(path: string): Promise<unknown>;
}

export const CHANGED = "Somebody changed that note while you were editing. Press Publish again to write yours over it.";
export class ChangedMeanwhile extends Refused {
  constructor() {
    super(CHANGED);
  }
}

/** The note at exactly this path; one that has moved on is not there. */
const readAt = async (io: NoteIO, path: string): Promise<ReadNote | null> => {
  const note = await io.read(path);
  return note?.path === path ? note : null;
};
const inFolder = (path: string): string => (isNotePath(path) ? path : `${path}/${ABOUT_NOTE}`);

/** Carries out one step; throws what went wrong, in words. `over`: write over what somebody changed since it was read. */
export async function runStep(step: PublishStep, io: NoteIO, over: boolean): Promise<void> {
  switch (step.kind) {
    case "move":
      try {
        return void (await io.move(step.from, step.to));
      } catch (issue) {
        if ((await readAt(io, inFolder(step.from))) === null && (await readAt(io, inFolder(step.to))) !== null) return;
        throw issue;
      }
    case "trash":
      try {
        return void (await io.trash(step.path));
      } catch (issue) {
        if ((await readAt(io, inFolder(step.path))) === null) return;
        throw issue;
      }
    case "seat.create":
    case "area.create": {
      const make = (text: string) => (step.kind === "seat.create" ? writePositionFields(text, { ...step.fields }) : withLines(text, step.changes));
      try {
        return void (await io.write(step.path, make(EMPTY_NOTE)));
      } catch (issue) {
        const there = await readAt(io, step.path);
        // Ours already, if it says all of it: the server may have added a line of its own, such as the position's number.
        if (there !== null && make(there.text) === there.text) return;
        throw there === null ? issue : new Refused("Somebody has put a note there since.");
      }
    }
    case "seat.write": {
      const note = await readAt(io, step.path);
      if (note === null) throw new Refused("That note isn’t there any more.");
      const text = writePositionFields(note.text, { ...step.fields });
      if (text === note.text) return;
      if (note.etag !== step.etag && !over) throw new ChangedMeanwhile();
      return void (await io.write(step.path, text, note.etag));
    }
    case "props": {
      const note = await readAt(io, step.path);
      if (note === null && step.of === "metric") throw new Refused("That note isn’t there any more.");
      const text = withLines(note?.text ?? EMPTY_NOTE, step.changes);
      if (text === note?.text) return;
      if (note !== null && saidNow(step, note.text) !== step.was && !over) throw new ChangedMeanwhile();
      return void (await io.write(step.path, text, note?.etag));
    }
  }
}

function saidNow(step: Extract<PublishStep, { kind: "props" }>, text: string): string {
  const properties = noteProperties(text) as ListNote["properties"];
  return step.of === "area" ? areaSaid(properties) : metricSaid(metricOf({ path: step.path, properties, heading: noteHeading(text) as string | null }));
}

/** Carries out `steps` in order. What is left when one fails, with why; nothing left when all are done. */
export async function runSteps(steps: readonly PublishStep[], io: NoteIO, over: boolean): Promise<{ left: readonly PublishStep[]; said: string; changed: boolean }> {
  for (const [at, step] of steps.entries()) {
    try {
      await runStep(step, io, over && at === 0);
    } catch (issue) {
      const changed = issue instanceof ChangedMeanwhile;
      const why = issue instanceof Refused ? issue.message : errorWords(issue, "Try again.");
      return { left: steps.slice(at), said: `${step.says} didn’t go through. ${why}`, changed };
    }
  }
  return { left: [], said: "", changed: false };
}

/** Whether a step gives a position to somebody else, which an owner's powers for its assistant may hang on. */
const movesHolder = (steps: readonly PublishStep[]): boolean => steps.some((step) => step.kind === "trash" || (step.kind === "seat.write" && "actor" in step.fields));

export interface Publishing {
  readonly busy: boolean;
  /** How many steps have not gone through, after one failed; null when nothing is half published. */
  readonly left: number | null;
  /** What went wrong, or null. */
  readonly said: string | null;
  /** Resolves true once every step is written. */
  publish(base: OrgModel, next: OrgModel): Promise<boolean>;
  /** Forget what has not gone through. */
  drop(): Promise<void>;
}

export function usePublish(context: { readonly id: string; readonly role?: string }, data: Pick<OrgData, "seats" | "send">): Publishing {
  const read = useReadNote({ peek: true });
  const write = useWriteNote();
  const { moveEntry: move, trashEntry: trash } = useMoveAndTrash(
    useAction(api.functions.files.moveEntry),
    useAction(api.functions.files.trashEntry),
  );
  const { busy, stuck } = useOrgDraft(context.id);
  const workspaceId = context.id as Id<"workspaces">;

  // Each announced once it has landed, so the rest of the console reloads what changed too.
  const told = (...paths: string[]) => paths.forEach((path) => announceBucketWrite({ workspaceId: context.id, path }));
  const io: NoteIO = {
    read: async (path) => {
      const note = await read({ workspaceId, path }).catch((issue: unknown) => {
        if (toFileError(issue).code === "FILE_NOT_FOUND") return null;
        throw issue;
      });
      if (note === null) return null;
      if (note.encrypted || typeof note.text !== "string") throw new Refused("That note is encrypted, so it can only be changed from inside it.");
      return { path: note.path, text: note.text, etag: note.etag };
    },
    write: async (path, text, etag) => {
      await write({ workspaceId, path, text, ...(etag === undefined ? {} : { expectedEtag: etag }) });
      told(path);
    },
    move: async (from, to) => {
      await move({ workspaceId, from, to });
      told(from, to);
    },
    trash: async (path) => {
      await trash({ workspaceId, path });
      told(path);
    },
  };

  /** An owner's grants, without the assistant powers left at an empty seat, as the seat settings panel leaves them. */
  const tidyGrants = async (steps: readonly PublishStep[]) => {
    const before = data.seats;
    if (context.role !== "owner" || before === null || before.stale || before.version === 0 || !movesHolder(steps)) return;
    const after = readSeatData(await data.send({ action: "chart", seats: true }));
    const { links, dropped } = linksAfterSeats(before.chart.links, after.chart.positions);
    if (dropped.length === 0) return;
    await data.send({ action: "configure", chart: chartForConfigure({ ...before.chart, positions: after.chart.positions }, links), expectedVersion: before.version });
  };

  const publish = async (base: OrgModel, next: OrgModel): Promise<boolean> => {
    // Read now, not from the last render: two presses, or the app closed and opened again, never publish twice.
    const now = orgDraft(context.id);
    if (now.busy) return false;
    const steps = now.stuck?.steps ?? publishPlan(base, next);
    setOrgDraft(context.id, () => ({ busy: true, settling: next }));
    const era = orgDraftEra();
    // Signed out meanwhile: nothing more is written for the account that left, and nothing of it is kept.
    const guarded = <A extends unknown[], R>(call: (...args: A) => Promise<R>) => async (...args: A) => {
      if (orgDraftEra() !== era) throw new Refused("Signed out.");
      return await call(...args);
    };
    const done = await runSteps(now.stuck?.left ?? steps, { read: io.read, write: guarded(io.write), move: guarded(io.move), trash: guarded(io.trash) }, now.stuck?.changed === true);
    if (orgDraftEra() !== era) return false;
    if (done.left.length === 0) await tidyGrants(steps).catch(() => undefined);
    setOrgDraft(context.id, () => ({ busy: false, stuck: done.left.length === 0 ? null : { ...done, steps }, moves: steps.filter((step) => step.kind === "move") }));
    return done.left.length === 0;
  };
  const drop = async () => {
    const was = orgDraft(context.id).stuck;
    setOrgDraft(context.id, () => ({ stuck: null, settling: null }));
    if (was !== null) await tidyGrants(was.steps.slice(0, was.steps.length - was.left.length)).catch(() => undefined);
  };
  return {
    busy,
    left: stuck?.left.length ?? null,
    said: stuck === null ? null : `${stuck.said} ${counted(stuck.left.length, "change")} left to publish.`,
    publish,
    drop,
  };
}
