import { ICONS } from "../console/files/contextIcons/drawings";
import { drawnStrokes } from "../console/files/jobIcons/geometry";
import { figureParts } from "../chaos/figureGeometry";
import { homeColors as C } from "../design/tokens/landingColors";

/**
 * The homepage's drawings as SVG markup: the app's own icons
 * (`contextIcons/drawings.ts`) and its own Tex (`figureGeometry.ts`), filled
 * with a colour laid slightly off the line. Nothing here is a new drawing.
 * Strings built from constants only, so they are safe to set as markup.
 */

/** The box a drawing's own points fill, in its 100 by 100 board. */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Tex's board on the page: wide enough for the waving arm. */
export const TEX_BOARD = 680;
/** The app's one seed for Tex, so this is the same Tex. */
const TEX_SEED = 7;

const numbers = (d: string) => (d.match(/-?[\d.]+/g) ?? []).map(Number);

function boxOf(paths: readonly string[]): Box {
  const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const path of paths) {
    const at = numbers(path);
    for (let i = 0; i + 1 < at.length; i += 2) {
      box.left = Math.min(box.left, at[i]!);
      box.right = Math.max(box.right, at[i]!);
      box.top = Math.min(box.top, at[i + 1]!);
      box.bottom = Math.max(box.bottom, at[i + 1]!);
    }
  }
  return box;
}

/** Whether a stroke ends near where it began, so there is an inside to colour. */
function closes(path: string): boolean {
  const at = numbers(path);
  return at.length > 12 && Math.hypot(at[0]! - at[at.length - 2]!, at[1]! - at[at.length - 1]!) < 16;
}

/** One of the app's icons: its brush strokes in `ink`, its shape filled with `fill` over the page's `ground`. */
export function iconInk(
  name: string,
  { ink, fill, ground, width }: { ink: string; fill: string; ground: string; width: number },
): { markup: string; box: Box } {
  const strokes = drawnStrokes(`icon:${name}`, name, ICONS[name]!);
  const paths = strokes.map((stroke) => stroke.d);
  const [shape] = paths.filter(closes);
  const plain = fill === C.paper || fill === "none";
  const under = shape === undefined || plain ? "" : `<path d="${shape}" fill="${ground}" stroke="none"/>`;
  const colour =
    shape === undefined ? "" : `<path d="${shape}" fill="${fill}" stroke="none"${plain ? "" : ' transform="translate(3.5 3)"'}/>`;
  const lines = strokes
    .map(
      ({ d, dry }) =>
        `<path d="${d}" stroke="${ink}" stroke-width="${width}"/>` +
        `<path d="${dry}" stroke="${ink}" stroke-width="${width * 0.42}" opacity=".55"/>`,
    )
    .join("");
  return { markup: under + colour + lines, box: boxOf(paths) };
}

/** Tex at a `chaos` of 100 (one big tangle) down to 4 (calm). `limbs` and `eyes` fade in, `weight` thickens the line. */
export function texInk(chaos: number, { limbs, eyes, weight }: { limbs: number; eyes: number; weight: number }): string {
  const parts = figureParts(chaos, { small: false, seed: TEX_SEED });
  const strands = parts.strands
    .map(
      ({ d, dry, width }) =>
        `<path d="${d}" stroke-width="${width * weight}"/>` + `<path d="${dry}" stroke-width="${width * 0.45 * weight}" opacity=".7"/>`,
    )
    .join("");
  const arms =
    limbs === 0 ? "" : parts.limbs.map(({ d, width }) => `<path d="${d}" stroke-width="${width * 1.5 * weight}" opacity="${limbs}"/>`).join("");
  const { googly } = parts;
  const face =
    eyes === 0
      ? ""
      : `<g opacity="${eyes}" transform="translate(${googly.x} ${googly.y}) scale(${googly.scale})">` +
        googly.whites
          .map((w) => `<ellipse cx="${w.cx}" cy="${w.cy}" rx="${w.rx}" ry="${w.ry}" fill="${C.paper}" stroke-width="${googly.outline}"/>`)
          .join("") +
        googly.pupils.map((p) => `<circle cx="${p.cx}" cy="${p.cy}" r="${p.r}" fill="${C.blue}" stroke="none"/>`).join("") +
        "</g>";
  return `<g stroke="${C.blue}">${strands}${arms}${face}</g>`;
}

