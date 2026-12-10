/**
 * The guide's pencil marks for the staff console's HTML (Sayo's approved mock, Dec 9, 2026: build every screen in its
 * style). The app draws these with `SketchMark`; the console is HTML strings, so this draws the same seeded strokes
 * (`sketchGeometry.ts`) as inline SVG, stretched to the words they sit under or behind.
 *
 * - `status(words, tone)`: a status as plain words with a mark, never a pill (guide sections 2 and 7): a green pencil
 *   underline on track, an amber one waiting, a red highlighter swipe blocked or failed, plain grey done.
 * - `face()`: someone's picture; with none, the grey person, never their initial in a coloured circle.
 * - `pencil(look, words)`: the mark alone, for the view switch (underline) and filters (loop).
 */
import { seedOf, sketchStrokes, type SketchLook } from "../../design/components/sketch/sketchGeometry";

/** The box the strokes are drawn in; the SVG stretches it to the words. */
const W = 100;
const H = 20;

/** The SVG for one look, seeded by the words so the same words keep the same drawing. */
export function pencil(look: SketchLook, words: string): string {
  const strokes = sketchStrokes(look, W, H, seedOf(look + words));
  const paths = strokes
    .map((s) =>
      s.pen === "tape"
        ? `<path d="${s.d}" class="tp"/>`
        : `<path d="${s.d}" stroke-width="${s.width.toFixed(2)}" opacity="${s.opacity}"${s.pen === "pencil" ? ' vector-effect="non-scaling-stroke"' : ""}/>`,
    )
    .join("");
  return `<svg class="mk mk-${look}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${paths}</svg>`;
}

/**
 * The old pill tones, read as status words: `ok`, `warn` (waiting) and `bad` (blocked or failed) get their mark;
 * `acc` is a fact about where you are (plain ink, never blue for a status); `team` and '' are quiet facts.
 */
export type Tone = "" | "ok" | "warn" | "bad" | "acc" | "team";

const LOOK: Partial<Record<Tone, SketchLook>> = { ok: "underline", warn: "underline", bad: "marker" };

/** Status words: `words` must already be escaped HTML. */
export function status(words: string, tone: Tone = ""): string {
  const look = LOOK[tone];
  return `<span class="stw${tone ? " " + tone : ""}">${look ? pencil(look, words) : ""}<span class="w">${words}</span></span>`;
}

const PERSON = '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20c1-4 4-5.5 7-5.5s6 1.5 7 5.5"/>';

/** A face: the grey person in a hairline circle (the console has no pictures to show). */
export const face = (size: 20 | 24 | 28 = 24) =>
  `<span class="face f${size}" aria-hidden="true"><svg viewBox="0 0 24 24">${PERSON}</svg></span>`;
