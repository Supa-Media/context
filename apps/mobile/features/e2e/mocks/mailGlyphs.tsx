/**
 * Four mail drawings for the components fixtures: an envelope, a sent plane, an envelope with a clock, and an envelope
 * with a check. They are drawn in the job icons' stroke language (`console/files/jobIcons/geometry.ts`): a 100-unit box,
 * fat round-capped strokes through Catmull-Rom curves, a seeded wobble, and a dry grain pass at heading size. Nothing
 * here is a new style; the ink comes from `inkFor`, as `JobIcon` takes it.
 *
 * `pen` is how the drawing is inked: 1 is the list weight `JobIcon` uses at list size, 2 the same drawn finer, and 3
 * the heading and tile ink with its grain. A fixture shows all three so the one that goes into the app is chosen by
 * looking, not by argument. Fixture-only: the app draws mail with the generic `Icon` until this is adopted.
 */

import { G, Path, Svg } from "react-native-svg";
import {
  JOB_ICON_VIEW_BOX,
  LIST_SIZE_MAX,
  arc,
  circle,
  drawnStrokes,
  inkFor,
  type JobIconInk,
  type Stroke,
} from "../../console/files/jobIcons/geometry";

export type MailGlyphKind = "mail" | "send" | "waiting" | "answered";
export type MailGlyphPen = 1 | 2 | 3;

/** Pen 2's stroke as a share of pen 1's: the same drawing, finer. */
const FINE_PEN = 0.7;

/** A rectangle with its corners rounded by `r`, as one closed loop of points. */
function roundedRect(x0: number, y0: number, x1: number, y1: number, r: number): Stroke {
  return [
    ...arc(x0 + r, y0 + r, r, r, 180, 270, 4),
    ...arc(x1 - r, y0 + r, r, r, 270, 360, 4),
    ...arc(x1 - r, y1 - r, r, r, 0, 90, 4),
    ...arc(x0 + r, y1 - r, r, r, 90, 180, 4),
    [x0, y0 + r],
  ];
}

/** The envelope: a rounded body and the V of its flap. */
function envelope(x0: number, y0: number, x1: number, y1: number): Stroke[] {
  const mid = (x0 + x1) / 2;
  return [roundedRect(x0, y0, x1, y1, 7), [[x0, y0], [mid, y0 + (y1 - y0) * 0.55], [x1, y0]]];
}

/** Each drawing's strokes, in the 100-unit box. */
const DRAWINGS: Readonly<Record<MailGlyphKind, readonly Stroke[]>> = {
  mail: envelope(12, 24, 88, 76),
  // A paper plane, with its fold.
  send: [
    [[12, 48], [88, 18], [62, 84], [48, 60], [12, 48]],
    [[48, 60], [88, 18]],
  ],
  // The envelope, with a clock at its lower right: a face and two hands.
  // The envelope drawn smaller, top left, so the mark at its corner stands clear of it instead of sitting on its line.
  waiting: [
    ...envelope(6, 14, 68, 58),
    circle(76, 74, 18, -100, 375, 14),
    [[76, 64], [76, 75], [85, 80]],
  ],
  // The envelope, with a check at its lower right, clear of the envelope.
  answered: [...envelope(6, 14, 68, 58), [[58, 76], [71, 89], [94, 62]]],
};

/** The ink one drawing is stroked with at one size and pen (`inkFor`, as `JobIcon` takes it). */
export function penInk(size: number, pen: MailGlyphPen): JobIconInk {
  // Pen 3 is the heading ink whatever the size: the grain the tile draws.
  if (pen === 3) return inkFor(LIST_SIZE_MAX + 1);
  const list = inkFor(size);
  return pen === 2 ? { ...list, width: list.width * FINE_PEN } : list;
}

/** A mail drawing, `size` points across, inked in `ink`. Decorative: the words beside it say what it is. */
export function MailGlyph({ kind, size, ink, pen = 1 }: { kind: MailGlyphKind; size: number; ink: string; pen?: MailGlyphPen }) {
  const { width, dryWidth, dryOpacity } = penInk(size, pen);
  const strokes = drawnStrokes(`mail-glyph:${kind}`, `mail-${kind}`, DRAWINGS[kind]);
  return (
    <Svg width={size} height={size} viewBox={JOB_ICON_VIEW_BOX} fill="none">
      <G stroke={ink} strokeLinecap="round" strokeLinejoin="round" fill="none">
        {strokes.map((stroke, index) => (
          <G key={index}>
            <Path d={stroke.d} strokeWidth={width} />
            {dryWidth === undefined ? null : <Path d={stroke.dry} strokeWidth={dryWidth} opacity={dryOpacity} />}
          </G>
        ))}
      </G>
    </Svg>
  );
}
