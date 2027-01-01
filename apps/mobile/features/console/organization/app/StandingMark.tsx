import { memo } from "react";
import { Path, Svg } from "react-native-svg";
import { useColors } from "../../../design/theme";
import { RING_BOX, ringPath, TICK } from "../../../design/components/sketch/ringGeometry";
import { Tape, toneOf } from "./chart/Tape";
import type { OrgMetric } from "./model";
import { along, standingOf, type Reading, type Standing } from "./readingWords";

/**
 * How one metric stands, drawn: a green ring with a tick on target, an amber stroke as far round as the number has come
 * when it is off, dashes with no reading, and a plain ring where there is no target to judge by. The words beside it say
 * the same (`readingLabel`), so a screen reader skips the drawing.
 */
export const StandingMark = memo(function StandingMark({ reading, metric, size, look }: { reading: Reading; metric: OrgMetric | undefined; size: number; look: "rings" | "color" }) {
  const standing = metric === undefined ? "none" : standingOf(reading);
  return <StandingDrawing standing={standing} part={metric === undefined ? 0 : along(reading, metric)} seed={metric?.id ?? "none"} size={size} look={look} />;
});

/** The drawing alone, for the key, which stands for no metric. */
export function StandingDrawing({ standing, part, seed, size, look }: { standing: Standing; part: number; seed: string; size: number; look: "rings" | "color" }) {
  const colors = useColors();
  if (look === "color") return <Tape tone={toneOf(standing, look)} seed={`swatch:${standing}`} style={{ width: size * 1.1, height: size * 0.7 }} />;
  const started = part > 0.02;
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${RING_BOX} ${RING_BOX}`} fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {standing === "none" ? <Path d={ringPath(1, 6.2, seed)} stroke={colors.muted} strokeWidth={1.3} strokeDasharray="2 2.9" /> : null}
      {standing === "free" ? <Path d={ringPath(1.03, 6.2, seed)} stroke={colors.muted} strokeWidth={1.3} /> : null}
      {standing === "good" ? (
        <>
          <Path d={ringPath(1.04, 6.6, seed)} stroke={colors.ok} strokeWidth={1.7} />
          <Path d={TICK} stroke={colors.ok} strokeWidth={1.7} />
        </>
      ) : null}
      {standing === "off" ? (
        <>
          <Path d={ringPath(1.03, 6.2, seed)} stroke={started ? colors.muted : colors.statusWarn} strokeWidth={started ? 1.1 : 1.4} opacity={started ? 0.6 : 1} />
          {started ? <Path d={ringPath(part, 6.3, seed)} stroke={colors.statusWarn} strokeWidth={3} /> : null}
        </>
      ) : null}
    </Svg>
  );
}
