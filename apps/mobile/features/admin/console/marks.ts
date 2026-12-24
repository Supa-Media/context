/**
 * The app's marks for the staff console's HTML (the look Dev approved on 2026-12-24, SUPA-337). The app draws them with
 * `PickedName` and `StatusWords`; the console is HTML strings, so this writes the same drawings as inline SVG.
 *
 * - `picked(words)`: the highlighter behind what is picked, its only meaning (a page, a view, a filter, a row).
 * - `status(words, tone)`: a status as its small drawn icon and plain words, never a pill, an underline or a swipe.
 * - `face()`: someone's picture; with none, the drawn person, never their initial in a coloured circle.
 */
import { seedOf, sketchStrokes } from "../../design/components/sketch/sketchGeometry";
import { HASH_STROKES } from "../../design/components/hashStrokes";
import { ic } from "./icons";

/** The box the swipe is drawn in; the SVG stretches it to the words. */
const W = 100;
const H = 20;

/** Words with the highlighter behind them; `html` must already be escaped. The same words keep the same drawing. */
export function picked(html: string): string {
  const paths = sketchStrokes("pick", W, H, seedOf(`pick${html}`)).map((s) => `<path d="${s.d}"/>`).join("");
  return `<span class="pk"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${paths}</svg><span class="w">${html}</span></span>`;
}

/** The name of a row or a choice, highlighted while it is the one picked. */
export const pickedIf = (on: boolean, html: string): string => (on ? picked(html) : html);

/**
 * The old pill tones, read as status words: `ok`, `warn` (waiting) and `bad` (blocked or failed) get their icon;
 * `acc`, `team` and '' are facts in words alone.
 */
export type Tone = "" | "ok" | "warn" | "bad" | "acc" | "team";

const ICON: Partial<Record<Tone, string>> = { ok: "ok", warn: "waiting", bad: "bad" };

/** Status words: `words` must already be escaped HTML. */
export function status(words: string, tone: Tone = ""): string {
  const icon = ICON[tone];
  return `<span class="stw${tone ? " " + tone : ""}">${icon ? ic(icon, "i si") : ""}<span class="w">${words}</span></span>`;
}

/** A face: the drawn person in a hairline circle (the console has no pictures to show). */
export const face = (size: 20 | 24 | 28 = 24) => `<span class="face f${size}" aria-hidden="true">${ic("person")}</span>`;

/**
 * The # writing itself, the app's one waiting mark; `waitBox` centres it where a list or a chart will be. Every part
 * that waits says so with one of these, and `oneWait` shows only the first: one page, one #, as `LoadingGroup` does.
 */
export const hash = () => `<span class="hash" role="status" aria-label="Loading"><svg viewBox="0 0 100 100" aria-hidden="true">${HASH_STROKES.map((d) => `<path d="${d}"/>`).join("")}</svg></span>`;
export const waitBox = () => `<div class="empty">${hash()}</div>`;

/** Which page is waiting and since when, so the mark carries on where it was when that page is drawn again. */
let waiting: { page: string; since: number } | null = null;

/**
 * Shows the first # that has a place on the screen and leaves the others quiet. Run after every draw and every fold. `over` is what
 * covers the page (the side panel on a phone), looked at first.
 */
export function oneWait(root: HTMLElement, over: HTMLElement | null, page: string, now = Date.now()): void {
  const inside = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>(".hash")];
  const waits = over === null ? inside(root) : [...inside(over), ...inside(root)];
  if (waits.length === 0) waiting = null;
  else if (waiting?.page !== page) waiting = { page, since: now };
  const first = waits.find((el) => (el.parentElement?.getClientRects().length ?? 0) > 0);
  for (const el of waits) {
    const was = el.classList.contains("on");
    el.classList.toggle("on", el === first);
    if (el === first && !was) el.style.setProperty("--since", `${(waiting?.since ?? now) - now}ms`);
  }
}
