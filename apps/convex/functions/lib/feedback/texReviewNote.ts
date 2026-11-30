/**
 * Where Tex's self-review notes go in the pinned context, and the little of a review Context still reads to put one
 * there (the Tex/Context split, 2026-11-30: Tex's Worker renders the notes, Context files them at paths it picks).
 *
 * Two kinds of note, both under the Areas folder's `tex-reviews/`: one per finished conversation, named for its
 * lowest score, and one a day, `scores/YYYY-MM-DD.md`.
 */

export const REVIEW_FOLDER = "tex-reviews";
const DEFAULT_AREAS_FOLDER = "areas";

/** What each score measures, 1 to 10, higher is better. */
export const SCORE_KEYS = ["goal", "independence", "turns", "friendly", "calm"] as const;
export type ScoreKey = (typeof SCORE_KEYS)[number];
export type Scores = Record<ScoreKey, number>;

/** The most texts a review counts the cost of. */
export const MAX_REVIEW_TEXTS = 40;

/** How many texts the person sent, a whole number 1 to `MAX_REVIEW_TEXTS`, or null. */
export function parseTexts(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_REVIEW_TEXTS ? value : null;
}

/** The scores, each a whole number 1 to 10, or null when any is missing or out of range. */
export function parseScores(value: unknown): Scores | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const scores = {} as Scores;
  for (const key of SCORE_KEYS) {
    const n = record[key];
    if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > 10) return null;
    scores[key] = n;
  }
  return scores;
}

/** `areas/tex-reviews`, under the folder doing the Areas job. */
export function reviewFolder(areas: string | null): string {
  const root = (areas ?? DEFAULT_AREAS_FOLDER).replace(/^\/+|\/+$/g, "");
  return `${root === "" ? DEFAULT_AREAS_FOLDER : root}/${REVIEW_FOLDER}`;
}

export function scoresNotePath(folder: string, day: string): string {
  return `${folder}/scores/${day}.md`;
}

/** The lowest score first, so a listing names what went worst: `2026-10-24 1631 independence 3 a1b2c3`. */
export function reviewNotePath(folder: string, input: { now: number; scores: Scores; id: string }): string {
  const stamp = new Date(input.now).toISOString();
  const worst = [...SCORE_KEYS].sort((a, b) => input.scores[a] - input.scores[b])[0];
  return `${folder}/${stamp.slice(0, 10)} ${stamp.slice(11, 13)}${stamp.slice(14, 16)} ${worst} ${input.scores[worst]} ${input.id.slice(0, 6)}.md`;
}
