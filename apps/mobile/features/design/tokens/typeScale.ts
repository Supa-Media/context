import { direction } from "./direction";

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
 * Note that `title` gets **smaller** on a phone, not larger: the measure it has
 * to fit into is roughly 342pt rather than 640, and a title that wraps to three
 * lines is not emphatic, it is in the way.
 */
const basePointerType = {
  /** Uppercase section labels, tracked +0.08em, weight 600. */
  label: 11,
  /** Counts, timestamps, paths, anything a row says about itself. */
  meta: 12,
  /** The default: tree rows, tabs, buttons, menu items, fields. */
  ui: 13,
  /** Settings prose, dialog bodies, empty states. */
  lede: 15,
  /** The note. Set against `layout.readingMeasureEm`. */
  body: 16,
  h3: 19,
  h2: 23,
  /** A note title. */
  title: 30,
  /**
   * The large title of the phone's two top pages, Inbox and Folders: Apple's
   * 34pt large title (board 1 of `meeting-2026-10-17/phone-inbox/`, approved
   * by Dev2 on 2026-10-17 as "EXACTLY like the mockups"). The tenth role, and
   * the one deliberate addition: a page's name, not a note's, which is why it
   * does not shrink on a phone the way `title` does.
   */
  page: 34,
  /** Marketing and first-run only; nothing in the console is this size. */
  display: 40,
} as const;

export const pointerType = (direction.type.pointer ? { ...basePointerType, ...direction.type.pointer } : basePointerType) as typeof basePointerType;
