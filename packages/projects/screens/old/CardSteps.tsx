/**
 * A project's step track on its Board card (the Projects redesign): a short window of its nearest `lifecycle.csv`, at the
 * meta size, read the way `RowStep` reads it. `useCardLifecycle` reads the lifecycle once for the card and says whether it
 * is the project's own copy (a folder's steps above it mean it has not started, so the card says "Not started"); `CardSteps`
 * draws the track from that result, with the open steps in plain words (the card's status words carry the mark).
 */

import { useMemo } from "react";
import { StepTrack } from "./StepTrack";
import type { CardLifecycle } from "../logic/cardLifecycle";
import { cardTrack } from "../logic/cardStatus";

export function CardSteps({ lifecycle }: { lifecycle: CardLifecycle | null }) {
  const track = useMemo(() => (lifecycle === null ? null : cardTrack(lifecycle.steps, lifecycle.own)), [lifecycle]);
  if (track === null || track.steps.length === 0) return null;
  return <StepTrack steps={track.steps} open={track.current} variant="meta" testIDPrefix="card-track" plainCurrent />;
}
