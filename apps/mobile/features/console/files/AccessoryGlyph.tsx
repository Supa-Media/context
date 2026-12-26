import { memo } from "react";
import { G, Path, Svg } from "react-native-svg";
import { ICONS } from "./contextIcons/drawings";
import { JOB_ICON_VIEW_BOX, arc, circle, drawnStrokes, inkFor, type Point, type Stroke } from "./jobIcons/geometry";

/**
 * The writing bar's keys, drawn in Context's own brush (owner, 2026-11-08:
 * "I don't love the icons on top of the keyboard … can we do context style?"),
 * and since the 2026-11-21 roast the right rail's buttons too (Dev2: "the
 * icons on the right need to match our iconography on the left").
 *
 * The same hand-drawn strokes as the folder icons (`contextIcons/`) and the
 * built-in folders (`jobIcons/geometry.ts`): the checklist is that set's own
 * drawing, the microphone and calendar its shapes pared down for a key, and the bulleted list, which the set has no use for,
 * is drawn here in the same 100-unit box.
 *
 * Decorative: every key carries its own accessible name.
 */

const dot = (x: number, y: number): Point[] => [[x - 0.6, y], [x + 0.6, y]];

const BULLETS: readonly Stroke[] = [
  dot(20, 28), [[38, 28], [84, 28]],
  dot(20, 50), [[38, 50], [84, 50]],
  dot(20, 72), [[38, 72], [84, 72]],
];

/** A panel with its side column: the column on the left, or mirrored on the right. */
const panel = (columnX: number): readonly Stroke[] => [
  [[14, 22], [86, 22], [86, 78], [14, 78], [14, 20]],
  [[columnX, 22], [columnX, 78]],
];

/** The live map: three notes joined by their links. */
const LINKS: readonly Stroke[] = [
  circle(24, 72, 7, -100, 375, 10),
  circle(76, 26, 7, -100, 375, 10),
  circle(78, 76, 7, -100, 375, 10),
  [[30, 66], [70, 32]],
  [[32, 73], [70, 75]],
];

/** Mail: an envelope, its flap folded to the middle (the Mail page, the owner's boards of 2026-11-25). */
const MAIL: readonly Stroke[] = [
  [[14, 26], [86, 26], [86, 76], [14, 76], [14, 24]],
  [[16, 28], [50, 54], [84, 28]],
];

/**
 * Agent Mail: an envelope with a robot's head over its corner, so the rail's button reads as mail with agents
 * (Dev2, 2026-11-26: "mail icon can be misleading, add robot icon to show agent", then "icon should be a bot and mail,
 * not just a bot").
 */
const AGENT_MAIL: readonly Stroke[] = [
  [[8, 42], [72, 42], [72, 88], [8, 88], [8, 40]],
  [[10, 44], [40, 66], [70, 44]],
  [[76, 6], [76, 14]],
  [[58, 16], [94, 16], [94, 40], [58, 40], [58, 14]],
  [[69, 25], [69, 31]],
  [[83, 25], [83, 31]],
];

/*
  At a key's size the set's own drawings carry too much: the calendar's dots and
  the microphone's base and cradle ran into one blot at 18px. These are the same
  shapes with only the strokes that read at that size: a calendar's page, rings
  and header; a microphone's capsule, cradle and stem, as Claude's own is drawn.
*/
const CALENDAR: readonly Stroke[] = [
  [[16, 24], [84, 24], [84, 84], [16, 84], [16, 22]],
  [[16, 44], [84, 44]],
  [[34, 12], [34, 30]],
  [[66, 12], [66, 30]],
];
const MIC: readonly Stroke[] = [
  [...arc(50, 28, 15, 15, 180, 360, 8), ...arc(50, 48, 15, 15, 0, 180, 8), [35, 27]],
  arc(50, 50, 29, 26, 0, 180, 10),
  [[50, 76], [50, 90]],
];

/** The org chart's rail button: one seat over a bus with three under it, the chart's own shape. */
const ORG: readonly Stroke[] = [
  [[36, 14], [64, 14], [64, 32], [36, 32], [36, 12]],
  [[50, 32], [50, 48]],
  [[20, 48], [80, 48]],
  [[20, 48], [20, 62]],
  [[50, 48], [50, 62]],
  [[80, 48], [80, 62]],
  [[10, 62], [30, 62], [30, 80], [10, 80], [10, 60]],
  [[40, 62], [60, 62], [60, 80], [40, 80], [40, 60]],
  [[70, 62], [90, 62], [90, 80], [70, 80], [70, 60]],
];

const GLYPHS = {
  checklist: ICONS.checklist!,
  bullets: BULLETS,
  mic: MIC,
  search: ICONS.search!,
  calendar: CALENDAR,
  people: ICONS.people!,
  org: ORG,
  page: ICONS.page!,
  key: ICONS.key!,
  // The Computers panel's rail button (docs/decisions/app-and-console/computers.md).
  laptop: ICONS.laptop!,
  links: LINKS,
  mail: MAIL,
  agentMail: AGENT_MAIL,
  panelLeft: panel(36),
  panelRight: panel(64),
} as const;

export type AccessoryGlyphName = keyof typeof GLYPHS;

export const AccessoryGlyph = memo(function AccessoryGlyph({
  name,
  size,
  color,
}: {
  name: AccessoryGlyphName;
  size: number;
  color: string;
}) {
  const strokes = drawnStrokes(`accessory:${name}`, name, GLYPHS[name]);
  const { width, dryWidth, dryOpacity } = inkFor(size);
  return (
    <Svg width={size} height={size} viewBox={JOB_ICON_VIEW_BOX} fill="none">
      <G stroke={color} strokeLinecap="round" strokeLinejoin="round" fill="none">
        {strokes.map((stroke, index) => (
          <G key={index}>
            <Path d={stroke.d} strokeWidth={width} />
            {dryWidth === undefined ? null : <Path d={stroke.dry} strokeWidth={dryWidth} opacity={dryOpacity} />}
          </G>
        ))}
      </G>
    </Svg>
  );
});
