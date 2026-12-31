/**
 * One workspace as Projects' own work sees it: the gateway's `apps/workspaceNotes.js`, and the questions its half of the
 * workspace object answers (`object/projectIdFacts.js`), by name.
 *
 *  - `numbers({floor, count, label})`: the next number, or `count` of them; an empty list where none comes.
 *  - `holding(n, label)`: the notes whose own id names `n`.
 *  - `all(asked)`: every project the caller may see, as `projectIds` lists them.
 */
import { workspaceNotes } from "../apps/workspaceNotes.js";
import { projectsApp } from "../../../../packages/projects/manifest.js";

const free = (n) => Number.isSafeInteger(n) && n > 0;

export function projectWorkspace(store, access) {
  return Object.freeze({
    ...workspaceNotes(store, projectsApp, access),
    async numbers(asked) {
      const answer = await store?.objectFacts?.({ ask: "projectIdNext", ...asked }).catch(() => null);
      // An object from before `count` answers one number alone.
      return (Array.isArray(answer?.ns) ? answer.ns : [answer?.n]).filter(free);
    },
    async holding(n, label) {
      const answer = await store.objectFacts({ ask: "projectIdFind", n, label });
      return Array.isArray(answer?.paths) ? answer.paths : [];
    },
    all: (asked) => store.objectFacts({ ask: "projectIds", ...asked }),
  });
}
