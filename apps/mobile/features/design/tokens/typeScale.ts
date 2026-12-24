// The pointer type scale on its own, with no React Native import, so a sheet
// that ships in a web view bundle (the editor's, the map's) can take its sizes
// from the tokens. `typography.ts` re-exports it beside the rest of the type
// tokens; import it from there everywhere else.

/**
 * The type scale.
 *
 * ## Why this file did not have one, and what that cost
 *
 * Colour, radii, spacing and shadows were all tokenised here and type was not,
 * so every screen picked its own size. The result, counted across `features/`
 * and `app/`: **26 distinct font sizes**, drifting in half-points — 10, 10.5,
 * 11, 11.5, 12, 12.5, 13, 13.5, 14, 14.5, 15, 15.5, 16, 16.5, 17 and up. That
 * is not a scale, it is a ramp with every rung on it, and it is the single
 * largest reason two panels built by two different hands never looked related.
 *
 * Ten sizes, integers only (nine until the phone's page title, 2026-10-17). Half-points were never a design decision; they
 * are what happens when somebody nudges a number until one screen looks right,
 * and they blur on any display that is not 2x.
 *
 * ## Two densities, one scale
 *
 * A phone is not this scale shrunk. `pointerType` and `touchType` are the same
 * nine roles at two sizes, and `typeFor(density)` picks one — the same shape as
 * `radii`'s pointer/phone split, which this file already argued for and which
 * was previously expressed as three lonely radius values.
 *
 * ## The four sizes of the interface (Dev, 2026-12-24, SUPA-337)
 *
 * Everything outside a note is one of four: 28 for a page's title and 20 for a
 * dialog's or a card's (both Libron), 15 on a pointer and 16 on a phone for
 * anything read or pressed, 13 for the quiet line under a name. So `label` and
 * `meta` are one size now, and so are `ui` and `lede`; the names stay because
 * they say what a line is for.
 *
 * Note that `title` gets **smaller** on a phone, not larger: the measure it has
 * to fit into is roughly 342pt rather than 640, and a title that wraps to three
 * lines is not emphatic, it is in the way.
 */
export const pointerType = {
  /** Uppercase section labels, tracked +0.08em, weight 600. */
  label: 13,
  /** Counts, timestamps, paths, anything a row says about itself. */
  meta: 13,
  /** The default: tree rows, tabs, buttons, menu items, fields. */
  ui: 15,
  /** Settings prose, dialog bodies, empty states. */
  lede: 15,
  /** The note. Set against `layout.readingMeasureEm`. */
  body: 16,
  h3: 20,
  h2: 23,
  /** A note title. */
  title: 28,
  /**
   * The title line of an open note (the H1). Libron 600, letter-spacing
   * -0.015em. 28 on a phone: `touchType.noteTitle`.
   */
  noteTitle: 32,
  /** Marketing and first-run only; nothing in the console is this size. */
  display: 40,
} as const;
