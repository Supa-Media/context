/**
 * The landing pages' sheet (`features/landing`): the Paper card's colours
 * (the link preview), a warm page with ink type and one blue square
 * for a full stop. The brand-blue accent and the sign-up card stay the app's.
 */
export const lightLandingColors = {
  paper: "#EDE4D3",
  paper2: "#F6F0E4",
  hair: "#D9CFBC",
  ink: "#15171B",
  ink2: "#55534E",
  blue: "#2F7BF5",
} as const;

export type LandingColors = Readonly<
  Record<keyof typeof lightLandingColors, string>
>;

export const darkLandingColors: LandingColors = {
  paper: "#17181B",
  paper2: "#1E1F23",
  hair: "#2E2F33",
  ink: "#F1ECE3",
  ink2: "#B4ADA2",
  blue: "#4C8EF7",
};

/**
 * Tex, the mascot, wherever it is drawn: the homepage and every chaos score
 * in the app. Brand blue ink with paper-white googly eyes, as approved on the
 * homepage (Dev, 2026-10-11). Dark mode lifts the blue so it reads on a dark
 * surface; the eyes stay white, as googly eyes are.
 */
export const texColors = {
  light: { ink: "#2A45CF", eye: "#FBFAF6", pupil: "#1A1714", sketchInk: "#2A45CF" },
  dark: { ink: "#8A9BF2", eye: "#FBFAF6", pupil: "#1A1714", sketchInk: "#3550E0" },
} as const;

/**
 * Page a, the homepage (`StoryPage.web`): the brand's blue and white (Dev,
 * 2026-12-26 and 27: "blue and white is cool", then "lets go with this for
 * now"). The same in light and dark, since the blue is the page.
 */
export const storyColors = {
  blue: texColors.light.ink,
  white: "#FFFDF9",
  ink: "#1A1714",
  /** Small print on white. */
  ink2: "#635C52",
  /** The outline of a field on white. */
  hair: "#D9CFBC",
  /** The note page's paper, behind the meeting note while it is written. */
  note: "#FBF8F0",
  /** What travels along a line to your notes. */
  highlighter: "#FFEB4A",
  /** A sign-up problem, on white. */
  bad: "#9A2B1F",
  /** The two people typing in the example note, in the app's own cursor colours. */
  cursorMom: "#2B6CB0",
  cursorSam: "#6B4FC0",
} as const;

/**
 * tex.lc (`features/tex/launch`): the brand guide's colours
 * (docs/brand/README.md) on direction A's lighter page ground. Paper is the
 * guide's, behind Tex's avatar; the period blue is the one in "Context."
 */
export const texLaunchColors = {
  page: "#F2F0EA",
  paper: "#EDE4D3",
  ink: "#16181C",
  ink2: "#55534E",
  blue: texColors.light.ink,
  period: "#2F7BF5",
} as const;
