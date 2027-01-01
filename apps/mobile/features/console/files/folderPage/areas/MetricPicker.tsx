/**
 * An area picks its one metric and the goal it is judged by, drawn by `packages/areas/screens/MetricPicker.tsx`. A goal is
 * said and written as the side panel says and writes it, `at most $3`, so the words on screen are the ones it is judged
 * by; a goal nobody changed is saved exactly as it was written. Save writes the seat's own line, `metrics: [...]`, to
 * the area's `about.md` (`areaMetric.ts`, `pickedEdit`), and nothing else.
 */
import { MetricPicker as Drawn } from "@context/areas/screens";
import { Spark } from "../../data/Parts";
import { directedTarget, leadingNumber, type TargetMode } from "../../data/targets";
import { GOAL_SHAPES, goalParts, goalTarget, saysDirection, type GoalWord } from "./goalDirection";
import type { Face } from "../Glyphs";
import type { MetricOption } from "./areaMetric";

export interface MetricPickerProps {
  /** The area as drawn: "Finance". */
  area: string;
  face: Face;
  /** Its owner as drawn, or null for none. */
  owner: string | null;
  /** The note Save writes: `areas/finance/about.md`. */
  aboutPath: string;
  options: readonly MetricOption[];
  /** The data folder's notes have come: an empty list is then "no metrics" rather than "not read yet". */
  known: boolean;
  /** The option the area's metric is now, by path; null for none or one only its `metrics.csv` reads. */
  current: string | null;
  /** The area's target as written, `over $5`, or null. */
  target: string | null;
  /** A phone's bottom sheet. */
  sheet: boolean;
  /** Makes a metric note and opens it; absent for someone who may not write. */
  onNewMetric?: () => void;
  /** Connect a source; absent for someone who may not. */
  onConnect?: () => void;
  /** Writes the seat line; resolves null once saved, or why not. `target`, when given, is the goal's line as it is written. */
  onSave: (option: MetricOption, mode: TargetMode, value: string, target?: string | null) => Promise<string | null>;
  onClose: () => void;
}

const MOST: GoalWord = "At most";
const modeOf = (shape: string): TargetMode => (shape === MOST ? "under" : "over");
/** What a row shows: nothing while the workspace is still working its value out. */
const valueOf = (shown: string) => (shown === "…" ? null : shown === "—" ? "No value" : shown);

export function MetricPicker({ area, aboutPath, options, known, current, target, sheet, onNewMetric, onConnect, onSave, onClose }: MetricPickerProps) {
  const { word, bar: now } = goalParts(target);
  /** The goal as Save writes it. */
  const lineOf = (shape: string, bar: string) => (shape === word && bar.trim() === now ? target : goalTarget(shape as GoalWord, bar));
  return (
    <Drawn
      area={area}
      compact={sheet}
      metrics={options.map(({ path, name, line, shown, series, duplicate }) => ({ path, name, from: duplicate ? "Another metric has this name" : line, value: valueOf(shown), trend: series.length < 2 ? null : <Spark series={series} target={null} compact={sheet} />, taken: duplicate }))}
      known={known}
      current={current}
      goal={{ shape: word, shapes: GOAL_SHAPES.map((each) => ({ id: each.word, label: each.word, detail: each.detail })), bar: now }}
      judged={(shape, bar) => {
        const line = lineOf(shape, bar);
        if (line === null) return "With no goal, the number is shown and not judged.";
        if (leadingNumber(line.replace(/\bby\s.+$/i, "")) === null) return "A goal with no number is shown and not judged.";
        return `On track when the latest value is ${saysDirection(line) ? "" : `${shape.toLowerCase()} `}${directedTarget(line)}.`;
      }}
      savedIn={aboutPath}
      onNew={onNewMetric ?? null}
      onConnect={onConnect ?? null}
      onSave={async (path, shape, bar) => {
        const option = options.find((each) => each.path === path);
        return option === undefined ? "That metric is gone. Pick another." : onSave(option, modeOf(shape), bar, lineOf(shape, bar));
      }}
      onClose={onClose}
    />
  );
}
