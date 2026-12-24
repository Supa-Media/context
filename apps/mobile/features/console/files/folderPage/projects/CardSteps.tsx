/**
 * A project's step track on its Board card (the Projects redesign): a short window of its nearest `lifecycle.csv`, at the
 * meta size, read the way `RowStep` reads it. `useCardLifecycle` reads the lifecycle once for the card and says whether it
 * is the project's own copy (a folder's steps above it mean it has not started, so the card says "Not started"); `CardSteps`
 * draws the track from that result, with the open steps in plain words (the card's status words carry the mark).
 */

import { useMemo } from "react";
import type { FolderListSource, IndexedLifecycle } from "../../listBlock/model";
import { StepTrack } from "./StepTrack";
import { lifecycleCandidates, parseLifecycle, type LifecycleStep } from "./lifecycle";
import { cardTrack } from "./cardStatus";
import { useNearestLifecycle } from "./useNearestLifecycle";

/** A card's lifecycle: its steps, and whether they are the project's own copy. */
export interface CardLifecycle {
  readonly steps: readonly LifecycleStep[];
  readonly own: boolean;
}

/** The card's lifecycle, read through the page's source or drawn from the project index's answer (`indexed`); null while it loads, or with no lifecycle anywhere above it. */
export function useCardLifecycle(
  source: FolderListSource | undefined,
  project: string,
  kind: "folder" | "note",
  indexed?: IndexedLifecycle,
): CardLifecycle | null {
  const candidates = useMemo(() => lifecycleCandidates(project, kind), [project, kind]);
  const nearest = useNearestLifecycle(source, candidates, indexed);
  const text = nearest !== null && nearest.body.kind === "text" ? nearest.body.text : null;
  const steps = useMemo(() => (text === null ? null : parseLifecycle(text)), [text]);
  if (nearest === null || steps === null) return null;
  return { steps, own: nearest.path === candidates[0] };
}

export function CardSteps({ lifecycle }: { lifecycle: CardLifecycle | null }) {
  const track = useMemo(() => (lifecycle === null ? null : cardTrack(lifecycle.steps, lifecycle.own)), [lifecycle]);
  if (track === null || track.steps.length === 0) return null;
  return <StepTrack steps={track.steps} open={track.current} variant="meta" testIDPrefix="card-track" plainCurrent />;
}
