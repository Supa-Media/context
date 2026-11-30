/**
 * Where somebody is inside the AI tab, as the part of the address after
 * `/admin/ai/`: a view, then a helper or skill, or a part of the folder.
 *
 *   /admin/ai[/helpers[/<helper>]]              helper agents (the default)
 *   /admin/ai/skills[/<skill>]                  skills, one opened beside
 *   /admin/ai/files[/<part>]                    the raw ai/ folder
 *
 * The bench's views (the overview's scores, jobs with their cases, setups,
 * runs and compare, and the activity of rounds) left with the bench for Tex's
 * repository (the clean split, 2026-11-29); an old address to one of them is
 * no place, and the tab opens at its default.
 *
 * Every segment after the view is a name from a note or from code, so it is
 * held to letters, digits, `.`, `_` and `-`: nothing else is a place.
 */

export const AI_VIEWS = ["helpers", "skills", "files"] as const;
export type AiViewKey = (typeof AI_VIEWS)[number];

export const FILE_PARTS = ["attention", "jobs", "skills", "tests", "setups", "results", "other"] as const;

export type AiPlace =
  | { view: "helpers"; helper: string | null }
  | { view: "skills"; skill: string | null }
  | { view: "files"; part: (typeof FILE_PARTS)[number] };

export const DEFAULT_AI_PLACE: AiPlace = { view: "helpers", helper: null };

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/** The place a sub-address names, or null when it names none. */
export function parseAiPlace(sub: string | null): AiPlace | null {
  if (sub === null || sub === "") return DEFAULT_AI_PLACE;
  const parts = sub.split("/");
  const [view, a, b, ...rest] = parts;
  if (rest.length > 0) return null;
  if (!(AI_VIEWS as readonly string[]).includes(view!)) return null;
  if ([a, b].some((part) => part !== undefined && !NAME.test(part))) return null;
  switch (view as AiViewKey) {
    case "helpers":
      return b === undefined ? { view: "helpers", helper: a ?? null } : null;
    case "skills":
      return b === undefined ? { view: "skills", skill: a ?? null } : null;
    case "files":
      if (b !== undefined) return null;
      if (a === undefined) return { view: "files", part: "attention" };
      return (FILE_PARTS as readonly string[]).includes(a) ? { view: "files", part: a as (typeof FILE_PARTS)[number] } : null;
  }
}

/** The sub-address for a place: the inverse of `parseAiPlace`, null for the default. */
export function aiSub(place: AiPlace): string | null {
  switch (place.view) {
    case "helpers":
      return place.helper === null ? null : `helpers/${place.helper}`;
    case "skills":
      return place.skill === null ? "skills" : `skills/${place.skill}`;
    case "files":
      return place.part === "attention" ? "files" : `files/${place.part}`;
  }
}
