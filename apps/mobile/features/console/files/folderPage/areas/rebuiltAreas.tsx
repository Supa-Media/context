/**
 * The list and the chart as the Areas app draws them (`packages/areas/screens`), handed what this page knows. For now
 * they stand beside today's, behind `areas.rebuilt-pages`, which is on for staff only (SUPA-553).
 */
import type { ComponentType } from "react";
import { AreasChart, AreasList, type AreaMetric, type AreasPageProps as DrawnProps, type MenuFrom } from "@context/areas/screens";
import type { AreaNode, Seat } from "../areaSeat";
import { useFolds, type FoldHome } from "../foldMemory";
import type { Face } from "../Glyphs";
import { areaTitle } from "../noteLines";
import { useFlagOrDefaultWhereConnected } from "../../../../flags/useFlag";
import { metricTip } from "./AreaMetricCell";
import { areaStatus } from "./areaStatus";
import { metricWords } from "./ChartMetric";
import { ObjectiveBar } from "./ObjectiveBar";
import { headlineOf, periodBeside } from "./headline";
import { pressPoint } from "./pressPoint";
import type { Reading } from "./readings";

export const REBUILT_AREAS_FLAG = "areas.rebuilt-pages";

/** For a fixture or a test: which version is drawn, whatever the switch says. */
export const rebuiltAreas: { forced: boolean | null } = { forced: null };

export function useRebuiltAreas(): boolean {
  const on = useFlagOrDefaultWhereConnected(REBUILT_AREAS_FLAG);
  return rebuiltAreas.forced ?? on;
}

/** An area's number as the app draws it, from its latest reading. */
export function metricFor(seat: Seat, reading: Reading | undefined): AreaMetric | null {
  const headline = headlineOf(seat, reading);
  if (headline === null) return null;
  return {
    label: headline.label,
    value: headline.value,
    goal: headline.goal,
    period: periodBeside(headline),
    // A target nobody has agreed yet judges nothing, and says so.
    status: headline.proposed && headline.value !== null ? { tone: "quiet", words: "Target proposed" } : areaStatus(headline.verdict, null),
    quiet: headline.proposed || headline.status === "hidden" || headline.status === "loading",
    climbed: <ObjectiveBar headline={headline} target={seat.metrics[0]?.target ?? null} />,
    tip: metricTip(headline),
    spoken: headline.proposed ? `${metricWords(headline)}, target proposed` : metricWords(headline),
  };
}

export interface RebuiltAreasProps {
  view: "list" | "chart";
  Mail: DrawnProps["Mail"];
  inside: boolean;
  tree: AreaNode;
  rootTitle: string;
  compact: boolean;
  faceOf: (owner: string | null) => Face;
  label: (owner: string) => string;
  reach: (owner: string) => string;
  readingOf: (seat: Seat) => Reading | undefined;
  onMenu: (seat: Seat, at: { x: number; y: number } | null) => void;
  onArea: (folder: string) => void;
  onAdd: ((parent: Seat) => void) | null;
  onAssign: ((seat: Seat) => void) | null;
  selected: string | null;
  rootPeeks: boolean;
  remember?: FoldHome;
}

export const RebuiltAreas: ComponentType<RebuiltAreasProps> = ({ view, readingOf, onMenu, onArea, rootPeeks, remember, ...page }) => {
  const [flipped, toggle] = useFolds(remember === undefined ? undefined : { ...remember, view });
  const top = page.tree.seat.folder;
  const drawn: DrawnProps = {
    ...page,
    nameOf: (seat) => areaTitle(seat.name),
    metricOf: (seat) => metricFor(seat, readingOf(seat)),
    // The list's top row starts open; every area starts folded.
    isOpen: (folder) => (view === "list" && folder === top) !== flipped.has(folder),
    toggle,
    onArea,
    onMenu: (seat, from: MenuFrom) => onMenu(seat, "nativeEvent" in from ? pressPoint(from) : from),
  };
  return view === "chart" ? <AreasChart {...drawn} /> : <AreasList {...drawn} rootPeeks={rootPeeks} />;
};
