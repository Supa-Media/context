/**
 * Publish: the steps of `publishPlan.ts`, one after another, each a write an agent can make the same way: a position's
 * note against the version read, an area's or metric's lines through the notes' own property writer, a folder moved or
 * put in the trash. It stops at the first that fails and says how far it got; pressing Publish again goes on from there.
 */
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { useAction } from "convex/react";
import { useCallback, useRef, useState } from "react";
import { errorWords } from "../files/browser/errorWords";
import type { FolderListSource } from "../files/listBlock/model";
import { useReadNote } from "../files/useReadNote";
import { useWriteNote } from "../files/useWriteNote";
import { writePositionFields } from "../settings/organization/PositionNoteForm";
import { chartForConfigure, linksAfterSeats } from "../settings/organization/seatSettings";
import { readSeatData } from "../settings/organization/useSeatSettings";
import type { OrgModel } from "./model";
import { publishPlan, type PublishStep } from "./publishPlan";
import { counted } from "./readingWords";
import type { OrgData } from "./useOrgData";

export interface PublishIO {
  /** Writes one step; throws what went wrong in words. `over`: write over a note changed since it was read. */
  run(step: PublishStep, over: boolean): Promise<void>;
}

/** Carries out `steps` in order. What is left when one fails, with why; nothing left when all are done. */
export async function runSteps(steps: readonly PublishStep[], io: PublishIO, over: boolean): Promise<{ left: readonly PublishStep[]; said: string }> {
  for (const [at, step] of steps.entries()) {
    try {
      await io.run(step, over && at === 0);
    } catch (issue) {
      return { left: steps.slice(at), said: `${step.says} didn’t go through. ${errorWords(issue, "Try again.")}` };
    }
  }
  return { left: [], said: "" };
}

const newNote = "---\n---\n";
export const CHANGED = "Somebody changed that note while you were editing. Press Publish again to write yours over it.";

/** Whether a step gives a position to somebody else, which an owner's powers for its assistant may hang on. */
const movesHolder = (steps: readonly PublishStep[]): boolean => steps.some((step) => step.kind === "trash" || (step.kind === "seat.write" && "actor" in step.fields));

export interface Publishing {
  readonly busy: boolean;
  /** The steps that have not gone through, after one failed; null when nothing is half published. */
  readonly left: number | null;
  /** What went wrong, or null. */
  readonly said: string | null;
  /** Resolves true once every step is written. */
  publish(base: OrgModel, next: OrgModel): Promise<boolean>;
  /** Forget what has not gone through. */
  drop(): void;
}

export function usePublish(context: { readonly id: string; readonly role?: string }, source: FolderListSource | undefined, data: Pick<OrgData, "seats" | "send">): Publishing {
  const read = useReadNote({ peek: true });
  const write = useWriteNote();
  const move = useAction(api.functions.files.moveEntry);
  const trash = useAction(api.functions.files.trashEntry);
  const [busy, setBusy] = useState(false);
  const [stuck, setStuck] = useState<{ left: readonly PublishStep[]; said: string } | null>(null);
  const running = useRef(false);
  const workspaceId = context.id as Id<"workspaces">;

  const run = async (step: PublishStep, over: boolean): Promise<void> => {
    if (step.kind === "move") return void (await move({ workspaceId, from: step.from, to: step.to }));
    if (step.kind === "trash") return void (await trash({ workspaceId, path: step.path }));
    if (step.kind === "props") {
      const why = source?.setProperties === undefined ? "You can’t change these notes." : await source.setProperties(step.path, step.changes, { create: step.create });
      if (why !== null) throw new Error(why);
      return;
    }
    if (step.kind === "seat.create") return void (await write({ workspaceId, path: step.path, text: writePositionFields(newNote, { ...step.fields }) }));
    const note = await read({ workspaceId, path: step.path });
    if (note.encrypted || typeof note.text !== "string") throw new Error("That note can’t be read.");
    if (note.etag !== step.etag && !over) throw new Error(CHANGED);
    const text = writePositionFields(note.text, { ...step.fields });
    if (text !== note.text) await write({ workspaceId, path: step.path, text, expectedEtag: note.etag });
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
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    const steps = stuck?.left ?? publishPlan(base, next);
    const done = await runSteps(steps, { run }, stuck !== null);
    if (done.left.length === 0) await tidyGrants(publishPlan(base, next)).catch(() => undefined);
    running.current = false;
    setBusy(false);
    setStuck(done.left.length === 0 ? null : done);
    return done.left.length === 0;
  };
  const drop = useCallback(() => setStuck(null), []);
  return {
    busy,
    left: stuck?.left.length ?? null,
    said: stuck === null ? null : `${stuck.said} ${counted(stuck.left.length, "change")} left to publish.`,
    publish,
    drop,
  };
}
