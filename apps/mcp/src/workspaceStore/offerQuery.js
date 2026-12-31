// The notes an app's offered index holds, wherever they are, for one value of a column it offers as a filter: from the
// notes holding that value (noteValues.js), or from the index's own list where those can't say. Only notes the reader may
// see are ever counted, and the reading of facts is the one a folder question gets.
import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";
import { offerQuestion } from "../apps/offerQuestion.js";
import { isPlumbing } from "../privacy/engine.js";
import { QUERY_NOTES } from "./noteQuery.js";
import { ReadLimit } from "./readLimit.js";

/** `queryNotes` is an `anywhere` reading (`noteQuery.js`). An answer names the notes it looked at in `matched`. */
export function offerQuery({ index, catalog, queryNotes }) {
  return async ({ offer, query, stamp, repeat }, sees) => {
    const offered = catalog.offered?.(offer);
    const asked = offered && offerQuestion(offered, query);
    if (!asked) return { served: false };
    const read = async (found) => {
      // Neither can say for certain yet. Asking again finds them further on.
      if (!found) return { served: true, error: "retry_query" };
      const candidates = found.filter(({ path }) => isNotePath(path) && !isPlumbing(path) && sees(path)).map(({ path, noteId }) => ({ path, noteId }));
      if (candidates.length > QUERY_NOTES) return { served: true, error: "folder_too_large" };
      return { ...await queryNotes({ candidates, query: asked.query, stamp, repeat }, sees), matched: candidates.map(({ path }) => path) };
    };
    try {
      return await read(index.valued(null, asked.field, asked.value) ?? index.selected(offered.selector));
    } catch (error) {
      if (error instanceof ReadLimit) return { served: true, error: error.message };
      throw error;
    }
  };
}
