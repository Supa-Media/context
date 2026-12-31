/** A project's health in words, the same on its row, its Board card and its panel. */

import type { FolderItem, FolderListSource } from "@context/sdk/folder";
import type { StatusTone } from "@context/sdk/screens";
import type { CardLifecycle } from "./cardLifecycle";
import { cardStatus } from "./cardStatus";
import { healthOf } from "./projectFilters";

const HEALTH_TONE: Record<ReturnType<typeof healthOf>["tone"], StatusTone> = { ok: "track", warn: "waiting", crit: "blocked" };

/**
 * A row's health words, the Board card's (`cardStatus`, from the project's own lifecycle; a folder's copy above it says
 * Not started). With no lifecycle source to read, today's `healthOf` words in the same tones. A done project says Done.
 */
export function healthWordsOf(
  item: FolderItem,
  now: number,
  done: boolean,
  lifecycleSource: FolderListSource | undefined,
  lifecycle: CardLifecycle | null,
): { tone: StatusTone; words: string } {
  if (done) return { tone: "done", words: "Done" };
  if (lifecycleSource === undefined) {
    const health = healthOf(item, now);
    return { tone: HEALTH_TONE[health.tone], words: health.label };
  }
  return cardStatus(lifecycle?.own === true ? lifecycle.steps : null, done);
}
