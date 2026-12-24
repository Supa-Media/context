import { ICONS } from "../../console/files/contextIcons/drawings";
import { arc, drawnStrokes, placeStrokes, type DrawnStroke, type Stroke } from "../../console/files/jobIcons/geometry";

/** What can stand in front of an Undo line: the sidebar's trash, a "!", a cloud crossed out. */
export type QuietIconName = "trash" | "bang" | "offline";

const OFFLINE: readonly Stroke[] = [
  [...arc(31, 60, 17, 17, 95, 250, 6), ...arc(50, 43, 20, 20, 195, 335, 7), ...arc(71, 60, 15, 17, 285, 440, 6), [30, 77]],
  [[20, 20], [82, 86]],
];

/** The brush strokes of one, drawn by the same hand as the folders' icons (`jobIcons/geometry.ts`). */
export function quietStrokes(name: QuietIconName): readonly DrawnStroke[] {
  if (name === "trash") return placeStrokes("trash");
  if (name === "bang") return drawnStrokes("icon:bang", "bang", ICONS.bang);
  return drawnStrokes("quiet:offline", "offline", OFFLINE);
}
