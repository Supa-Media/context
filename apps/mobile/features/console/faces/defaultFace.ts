import { DEFAULT_FACE_GROUNDS, DEFAULT_FACE_INK } from "../../design/tokens/colors";
import { PERSON_DRAWINGS, type PersonDrawing } from "./personDrawings";

/**
 * The face somebody has before they choose one: one of sixteen brush drawings
 * on one of nine grounds, both picked from their handle (Dev, 2026-12-24,
 * replacing the Supa mark: "lets not use supa cards anymore. maybe we can make
 * a set list of context styled icons?"). The same handle is the same picture on
 * every device and in every session, and a person cannot change it except by
 * uploading a photo or choosing a workspace icon.
 *
 * React-free, so the editor's DOM (comment cards, typing flags) draws the same
 * face as the app's own components (`PersonFace`).
 */

export interface DefaultFace {
  ground: string;
  drawing: PersonDrawing;
  /** The drawing alone, as an SVG data URL, for the DOM and the map's canvas. */
  logo: string;
}

/**
 * FNV-1a over the handle's lowercase characters, without its `@`, so `@Seyi`,
 * `@seyi` and `seyi` are one person, then Murmur3's finaliser. FNV's low bits
 * barely move between short, similar handles, and a colour is picked from the
 * low bits, so without the finaliser short handles landed on one colour. Deliberately a fixed algorithm rather than anything seeded: the
 * whole point is that it never changes.
 */
export function faceIndex(name: string | null | undefined): number {
  return nameHash((name ?? "").trim().replace(/^@/, "").toLowerCase()) % (DEFAULT_FACE_GROUNDS.length * PERSON_DRAWINGS.length);
}

/** The hash itself, unsigned, for whatever else is picked from a name for good (`botCharacter.ts`). */
export function nameHash(key: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b) >>> 0;
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35) >>> 0;
  hash ^= hash >>> 16;
  return hash >>> 0;
}

/** Where a drawing sits in its circle: smaller than the box, and nudged to look centred. */
export const drawingPlace = (drawing: PersonDrawing): string => `translate(${16 + drawing.nudge[0]} ${16 + drawing.nudge[1]}) scale(0.68)`;
export const DRAWING_WIDTH = 10.5;

function drawingUrl(drawing: PersonDrawing): string {
  const paths = drawing.paths.map((d) => `<path d="${d}"/>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><g transform="${drawingPlace(drawing)}" fill="none" stroke="${DEFAULT_FACE_INK}" stroke-width="${DRAWING_WIDTH}" stroke-linecap="round" stroke-linejoin="round">${paths}</g></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** Every drawing as a picture, in the order `faceIndex` counts them. */
export const FACE_MARKS: readonly string[] = PERSON_DRAWINGS.map(drawingUrl);

export function defaultFace(name: string | null | undefined): DefaultFace {
  const index = faceIndex(name);
  const at = Math.floor(index / DEFAULT_FACE_GROUNDS.length);
  return { ground: DEFAULT_FACE_GROUNDS[index % DEFAULT_FACE_GROUNDS.length]!, drawing: PERSON_DRAWINGS[at]!, logo: FACE_MARKS[at]! };
}
