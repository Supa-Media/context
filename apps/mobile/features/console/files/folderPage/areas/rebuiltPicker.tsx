/**
 * The metric picker as the Areas app draws it (`packages/areas/screens/MetricPicker.tsx`), handed what today's picker is
 * handed (`MetricPicker.tsx`) and saving the same line. A goal's shape is said as the panel says it: `over $5` is
 * "At least $5".
 */
import { MetricPicker as Drawn } from "@context/areas/screens";
import { Spark } from "../../data/Parts";
import { splitTarget, targetWords, type TargetMode } from "../../data/targets";
import { GOAL_SHAPES, goalParts, type GoalWord } from "./goalDirection";
import type { MetricPickerProps } from "./MetricPicker";

const MOST: GoalWord = "At most";
const modeOf = (shape: string): TargetMode => (shape === MOST ? "under" : "over");

export function RebuiltPicker({ area, aboutPath, options, known, current, target, sheet, onNewMetric, onConnect, onSave, onClose }: MetricPickerProps) {
  const { word, bar: now } = goalParts(target);
  return (
    <Drawn
      area={area}
      compact={sheet}
      metrics={options.map(({ path, name, line, shown, series, duplicate }) => ({ path, name, from: line, value: shown, trend: series.length < 2 ? null : <Spark series={series} target={null} compact={sheet} />, taken: duplicate }))}
      known={known}
      current={current}
      goal={{ shape: word, shapes: GOAL_SHAPES.map((each) => ({ id: each.word, label: each.word, detail: each.detail })), bar: now }}
      judged={(shape, bar) => {
        const said = targetWords(modeOf(shape), bar);
        return said === null ? "With no goal, the number is shown and not judged." : `On track when the latest value is ${shape.toLowerCase()} ${splitTarget(said).value}.`;
      }}
      savedIn={aboutPath}
      onNew={onNewMetric ?? null}
      onConnect={onConnect ?? null}
      onSave={async (path, shape, bar) => {
        const option = options.find((each) => each.path === path);
        return option === undefined ? "That metric is gone. Pick another." : onSave(option, modeOf(shape), bar);
      }}
      onClose={onClose}
    />
  );
}
