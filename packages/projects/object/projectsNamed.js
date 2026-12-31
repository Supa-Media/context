import { IDS_ASKED } from "./projectIdFacts.js";

/** The projects somebody's words are about, by their IDs or by their folder, and the notes that hold those IDs. */

const PROJECT_ID = /\b[A-Z][A-Z0-9-]{0,40}-[1-9]\d{0,6}\b/g;
const PROJECT_FOLDER = /(?:^|[\s([`"'<])((?:[\w-]+\/)?projects\/[\w-]+)(?=\/|[\s)\]`"'>|.,;:]|$)/g;

/** `{ids, notes}`: the IDs the words spell, and the front note of each `projects/<name>` in them, each once. */
export function projectsNamed(words) {
  const said = typeof words === "string" ? words : "";
  return { ids: [...new Set(said.match(PROJECT_ID) ?? [])], notes: [...new Set([...said.matchAll(PROJECT_FOLDER)].map((match) => `${match[1]}/about.md`))] };
}

/**
 * Where the projects holding `ids` are: those alone from the index, or every project where it can't
 * answer or is asked for more than it looks up at once.
 */
export const projectPlaces = (facts) => (ids, sees) => {
  const { projects = [], index } = facts.projectList?.({ index: "serve", sheets: false, ...(ids.length > IDS_ASKED ? {} : { ids }) }, sees) ?? {};
  return { found: projects, whole: index?.answered !== "index" };
};
