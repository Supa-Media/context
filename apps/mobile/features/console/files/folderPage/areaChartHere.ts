/** What the Areas app gives the org chart (`areaChart.ts`), as this build has it; null with no Areas app. */

import type { AreaChart } from "./areaChart";
import { AREAS } from "./areasHere";
import { ChartMetric, metricWords } from "./areas/ChartMetric";
import { ObjectiveBar } from "./areas/ObjectiveBar";
import { useAreaHeadlines } from "./areas/useAreaHeadlines";

export const AREA_CHART: AreaChart | null = AREAS && { ...AREAS, useHeadlines: useAreaHeadlines, Metric: ChartMetric, metricWords, Bar: ObjectiveBar };
