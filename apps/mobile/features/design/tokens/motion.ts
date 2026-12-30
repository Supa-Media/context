/**
 * How the app moves: three quick speeds on one curve, and one slow one for a highlight (UI guide, section 6).
 *
 * The speed says how far the change is from the finger, so a person learns what each one means:
 *
 * - **quickMs**, under your finger: a press, a hover, a tick, and a menu, question or Undo line leaving.
 * - **layoutMs**, something changes or makes room: a row, notice or panel arriving or going, a menu or question
 *   arriving, a switch, a page on a computer.
 * - **crossMs**, something crosses the screen: a page on a phone.
 * - **highlightMs**, the highlighter swiping on behind what you picked. It is the one place the app takes its time:
 *   the length every highlight had in the mock when Dev asked for its slow motion to be the real speed.
 *
 * The three were 600, 1000 and 1400 for a few hours on Dec 24, 2026: the playable mock's slow motion, which Dev had
 * asked to be the real speed. Felt in the app, a menu was "very slow to pop up", and Dev said what had been meant:
 * "with the slow motion speed i was really just talking about the highlights. not for every animation there".
 *
 * The same numbers everywhere is the point: two things that ease at different speeds on one screen look like two
 * bugs rather than one design. Another speed is a finding, not a choice.
 *
 * **ease** starts quickly (the change answers at once) and settles softly. Nothing bounces, overshoots or springs.
 */
export const motion = {
  quickMs: 120,
  layoutMs: 200,
  crossMs: 280,
  highlightMs: 1000,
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
  /**
   * Half a breath: the other beat something live keeps, fading down and back up while a bot works, a note is on its
   * way or the map is live. Like `liveMs` it is a beat, not a change to follow.
   */
  breathMs: 800,
  ease: "cubic-bezier(0.2, 0, 0, 1)",
  /** `ease` as numbers, for `Easing.bezier(...easeBezier)`: `Easing` takes no CSS string. */
  easeBezier: [0.2, 0, 0, 1],
} as const;

/**
 * The homepage's one opening (`features/landing/shelfScene.ts`): the drawings
 * fly to their shelves while the tangle settles into Tex. Told once a visit,
 * so it is slower than anything in the app.
 */
export const homeOpening = {
  texMs: 1650,
  flyMs: 1150,
  shelfMs: 700,
  shelfWaitMs: 600,
  wordsMs: 800,
  wordsWaitMs: 700,
  fly: "cubic-bezier(.6,0,.12,1)",
} as const;
