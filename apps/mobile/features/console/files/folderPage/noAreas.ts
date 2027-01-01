/**
 * `areasHere.ts`, `areaChartHere.ts`, `areaChoicesHere.ts`, `areaPreloadHere.ts` and `areasSlotHere.ts` in a console built without the Areas app: no folder is an
 * area, so the Areas folder is its ordinary files. `scripts/without-app.mjs` puts this in their place.
 */
import type { AreaChart } from "./areaChart";
import type { PreloadAreas, UseAreaChoices } from "./areaReads";
import type { AreaReader } from "./areaSeat";

export const AREAS: AreaReader | null = null;
export const AREA_CHART: AreaChart | null = null;
export const USE_AREA_CHOICES: UseAreaChoices | null = null;
export const PRELOAD_AREAS: PreloadAreas | null = null;
export const forgetAreaReadings: ((workspaceId?: string) => void) | null = null;

export function useAreasAppSlot(_compact: boolean, _page: unknown): null {
  return null;
}
