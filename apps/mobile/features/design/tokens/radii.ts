import { direction } from "./direction";

const base = {
  /* ------------------------------------------------------------------ *
   * Three corners, and a pill.
   *
   * These eleven names used to hold nine values — 6, 7, 8, 9, 10, 11, 12, 13,
   * 16, 26 — which is a ramp rather than a family: no two of them read as
   * related, and a row at 7 inside a card at 12 inside a panel at 13 has three
   * corners that disagree by a point each, which is exactly close enough to
   * look like a mistake and not close enough to look like a decision.
   *
   * The names are kept, because they say where a radius belongs and there are
   * call sites for all of them. What changed is that they now resolve to three
   * values chosen to nest:
   *
   *   **inner 6** — a row, a chip, an input, a small button.
   *   **container 10** — a card, a panel, a menu, a popover.
   *   **outer 16** — a window, a dialog, anything that is the widest thing on
   *   the screen.
   *
   * The nesting rule is that a child's radius is its parent's minus the
   * padding between them: 16 − 6 = 10, 10 − 4 = 6. Concentric corners are the
   * difference between nested panels looking drawn and looking stacked.
   * ------------------------------------------------------------------ */
  xs: 6,
  sm: 6,
  md: 6,
  lg: 6,
  xl: 10,
  card: 10,
  panel: 10,
  cta: 10,
  console: 16,
  tile: 16,
  pill: 999,

  /* ------------------------------------------------------------------ *
   * Phone geometry.
   *
   * The owner picked one nesting family for desktop and phone on Dec 4, 2026
   * (Radius A: 6, 10, 16). The phone names are kept because they say where a
   * radius belongs, and they now resolve onto that family: a grouped card or
   * sheet and anything floating is outer 16, and a square phone control is
   * container 10.
   * ------------------------------------------------------------------ */
  /** A grouped list card, and the drawer's trailing corners: the outer 16. */
  sheet: 16,
  /** The floating toolbar and anything else lying over the note: the outer 16. */
  floating: 16,
  /** A square control on a phone (a circular button is `pill`): the container 10. */
  control: 10,
} as const;

/** In a fixture build drawing a style direction (`direction.ts`), its corners; otherwise today's. */
export const radii = (direction.radii ? { ...base, ...direction.radii } : base) as typeof base;
