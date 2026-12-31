/**
 * The Areas app as this build has it. Bots, the org chart and the page that draws the Areas folder ask it through here,
 * and each takes null for no Areas app at all: a bot then holds no area, and the org chart draws positions alone. The
 * org chart's own parts are in `areaChartHere.ts`, apart so a page of bots does not load them.
 */

import { forgetReadings } from "./areas/keptReadings";
import { areaTree, isArea, seatOf } from "./areas/seat";
import type { AreaReader } from "./areaSeat";

export const AREAS: AreaReader | null = { areaTree, isArea, seatOf };

/** Drops the metric readings kept for the account that is leaving (`offline/forget.ts`), or for one workspace. */
export const forgetAreaReadings: ((workspaceId?: string) => void) | null = forgetReadings;
