import { Path, Svg } from "react-native-svg";
import { glyph, type DrawFn } from "./primitives";

type BellIconName = "bell" | "bellOn" | "bellOff";

/**
 * The bell: a note's Subscribe to comments, off and on, and Agent Mail's Mute (projects/doc-collaboration, part 1).
 *
 * One closed outline for the body (a dome on two straight sides flaring to a flat rim) and the clapper as its own arc
 * under the rim. `bellOn` is the same outline filled, the swap a mode change makes in the note's icon row; `bellOff`
 * is the outline with a slash corner to corner, the way `cloudOff` says "not".
 */
const BODY = "M 0.27 0.68 L 0.27 0.46 A 0.23 0.23 0 0 1 0.73 0.46 L 0.73 0.68 L 0.82 0.76 L 0.18 0.76 Z";
const CLAPPER = "M 0.42 0.84 A 0.08 0.08 0 0 0 0.58 0.84";

export const bellIcons: Record<BellIconName, DrawFn> = {
  bell: (u, w, c) => glyph("bell", u, w, c, { paths: [BODY, CLAPPER] }),

  bellOn: (u, w, c) => (
    <Svg key="bellOn" width={u} height={u} viewBox="0 0 1 1">
      <Path d={BODY} fill={c} stroke={c} strokeWidth={w / u} strokeLinejoin="round" strokeLinecap="round" />
      <Path d={CLAPPER} fill="none" stroke={c} strokeWidth={w / u} strokeLinejoin="round" strokeLinecap="round" />
    </Svg>
  ),

  bellOff: (u, w, c) => glyph("bellOff", u, w, c, { paths: [BODY, CLAPPER, "M 0.14 0.14 L 0.86 0.9"] }),
};
