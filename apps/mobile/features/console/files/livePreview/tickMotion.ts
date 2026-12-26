/**
 * Checking off a task in a note: the box fills as the tick is drawn (120), then a line crosses the words out and they
 * turn grey (200). UI guide, section 6.
 *
 * Played with `element.animate` on what the press just redrew, never with a class or a CSS animation. The editor
 * watches its own DOM, so an attribute changed on a line is an edit to it; and it draws a line again whenever it
 * scrolls into view, which would play a CSS animation for every finished task in the note.
 *
 * The fifth task in a minute skips the line and only greys: somebody working down a list has seen it.
 */
import { motion } from "../../../design/tokens/motion";

const A_MINUTE = 60_000;
const LINES_A_MINUTE = 4;
let ticks: number[] = [];

/** Whether this tick, at `now`, still draws its line. */
export function drawsLine(now: number): boolean {
  ticks = [...ticks.filter((at) => now - at < A_MINUTE), now];
  return ticks.length <= LINES_A_MINUTE;
}

/** `line` is the editor line the ticked task is on, already drawn as done. */
export function playTick(line: HTMLElement): void {
  if (typeof line.animate !== "function") return;
  if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const ease = { easing: motion.ease, fill: "backwards" } as const;
  const box = line.querySelector<HTMLElement>(".cm-lp-task-box");
  if (box !== null) {
    box.animate([{ background: "transparent" }, {}], { duration: motion.quickMs, ...ease });
    box.animate([{ clipPath: "inset(-2px 100% -2px -2px)" }, { clipPath: "inset(-2px)" }], {
      duration: motion.quickMs,
      pseudoElement: "::after",
      ...ease,
    });
  }
  const drawn = drawsLine(Date.now());
  const before = getComputedStyle(line).color;
  for (const words of line.querySelectorAll<HTMLElement>(".cm-lp-task-done")) {
    const timing = { duration: motion.layoutMs, delay: motion.quickMs, ...ease };
    words.animate([{ color: before }, {}], timing);
    if (!drawn) continue;
    // An underline cannot be drawn part way, so while it arrives the line is a background growing to its place.
    const pencil = {
      backgroundImage: "linear-gradient(currentColor, currentColor)",
      backgroundRepeat: "no-repeat",
      backgroundPosition: "0 56%",
      textDecorationColor: "transparent",
    };
    words.animate([{ ...pencil, backgroundSize: "0 1px" }, { ...pencil, backgroundSize: "100% 1px" }], timing);
  }
}
