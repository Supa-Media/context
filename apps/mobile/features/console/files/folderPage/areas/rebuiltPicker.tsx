/**
 * The metric picker as the Areas app draws it (`packages/areas/screens/MetricPicker.tsx`), handed what today's picker is
 * handed (`MetricPicker.tsx`). A goal is said and written as the side panel says and writes it, `at most $3`, so the words
 * on screen are the ones it is judged by; a goal nobody changed is saved exactly as it was written.
 */
import { MetricPicker as Drawn } from "@context/areas/screens";
import { Spark } from "../../data/Parts";
import { directedTarget, leadingNumber, type TargetMode } from "../../data/targets";
import { GOAL_SHAPES, goalParts, goalTarget, saysDirection, type GoalWord } from "./goalDirection";
import type { MetricPickerProps } from "./MetricPicker";

const MOST: GoalWord = "At most";
const modeOf = (shape: string): TargetMode => (shape === MOST ? "under" : "over");
/** What a row shows: nothing while the workspace is still working its value out. */
const valueOf = (shown: string) => (shown === "…" ? null : shown === "—" ? "No value" : shown);

export function RebuiltPicker({ area, aboutPath, options, known, current, target, sheet, onNewMetric, onConnect, onSave, onClose }: MetricPickerProps) {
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
