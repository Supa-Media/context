/**
 * How the app moves: three speeds on one curve (UI guide, section 6; approved by Dev, 2026-12-24).
 *
 * The speed says how far the change is from the finger, so a person learns what each one means:
 *
 * - **quickMs**, under your finger: a press, a hover, a tick, and a menu, question or Undo line leaving.
 * - **layoutMs**, something changes or makes room: a row, notice or panel arriving or going, a menu or question
 *   arriving, a switch, a pick, a page on a computer.
 * - **crossMs**, something crosses the screen: a page on a phone, a status mark drawing on.
 *
 * The same numbers everywhere is the point: two things that ease at different speeds on one screen look like two
 * bugs rather than one design. A fourth speed is a finding, not a choice.
 *
 * **ease** starts quickly (the change answers at once) and settles softly. Nothing bounces, overshoots or springs.
 */
export const motion = {
  quickMs: 600,
  layoutMs: 1000,
  crossMs: 1400,
  /**
   * How long a wait stays quiet before the loading state says what is happening (UI guide, section 7: "after about
   * 1 second, say what is happening"), so a quick answer never flashes a spinner. Drawn by `Loading`.
   */
  loadingQuietMs: 1000,
  /**
   * One beat of something live: the dots while somebody is typing. A live indicator is the only thing that loops, and
   * its beat is its own: it is not a change to follow, so it is none of the three speeds.
   */
  liveMs: 300,
  ease: "cubic-bezier(0.2, 0, 0, 1)",
  /** `ease` as numbers, for `Easing.bezier(...easeBezier)`: `Easing` takes no CSS string. */
  easeBezier: [0.2, 0, 0, 1],
} as const;
