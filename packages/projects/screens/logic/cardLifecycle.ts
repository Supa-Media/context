/** A project's nearest `lifecycle.csv` as its Board card reads it, once for the card, the way `RowStep` reads it. */

import { useMemo } from "react";
import type { FolderListSource } from "@context/sdk/folder";
import { lifecycleCandidates, parseLifecycle, type LifecycleStep } from "./lifecycle";
import { useNearestLifecycle } from "./useNearestLifecycle";

/** A card's lifecycle: its steps, and whether they are the project's own copy. */
export interface CardLifecycle {
  readonly steps: readonly LifecycleStep[];
  readonly own: boolean;
}

/** The card's lifecycle, read through the page's source; null while it loads, or with no lifecycle anywhere above it. */
export function useCardLifecycle(source: FolderListSource | undefined, project: string, kind: "folder" | "note"): CardLifecycle | null {
  const candidates = useMemo(() => lifecycleCandidates(project, kind), [project, kind]);
  const nearest = useNearestLifecycle(source, candidates, true);
  const text = nearest !== null && nearest.body.kind === "text" ? nearest.body.text : null;
  const steps = useMemo(() => (text === null ? null : parseLifecycle(text)), [text]);
  if (nearest === null || steps === null) return null;
  return { steps, own: nearest.path === candidates[0] };
}
