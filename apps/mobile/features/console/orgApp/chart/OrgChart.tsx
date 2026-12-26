import { useOrg } from "../orgUi";
import { ChartCanvas } from "./ChartCanvas";
import { ChartTree } from "./ChartTree";

/** The chart: a card for each position, showing as much as the list on the left asks for. On a phone it is a list. */
export function OrgChart() {
  return useOrg().compact ? <ChartTree /> : <ChartCanvas />;
}
