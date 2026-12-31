// A folder question answered from the notes holding one value (noteValues.js):
// their places now, this folder's rows among them, only those the reader may
// see, and then the same reading of facts any folder question gets.
import { checkedQuery } from "../../../../packages/sdk/queryNotes.js";
import { queryExtension } from "../queryExtensions.js";
import { isFolderRow } from "./folderRow.js";
import { QUERY_NOTES, emptyQueryPage } from "./noteQuery.js";

/** The exact value a question asks of an offered column, `[field, value]`, or null: it has none, or asks for more than rows. */
export function valueAsked(columns, input) {
  if (!columns.length) return null;
  const query = checkedQuery(input);
  if (query.aggregate || query.linksTo || queryExtension(query)) return null;
  const field = columns.find((name) => typeof query.where[name]?.eq === "string");
  return field === undefined ? null : [field, query.where[field].eq];
}

/** `{served: false}` wherever the folder has to be read instead. An answer from here names the notes it looked at in `matched`. */
export function matchedQuery({ index, columns, queryNotes }) {
  return async ({ folder, query, stamp, repeat }, sees, folderSees) => {
    const asked = valueAsked(columns, query);
    const found = asked && index.valued(folder, ...asked);
    if (!found) return { served: false };
    const candidates = found.filter(({ path }) => isFolderRow(path, folder + "/") && sees(path));
    if (candidates.length > QUERY_NOTES) return { served: false };
    if (!folderSees(folder) || !candidates.length) return query.cursor ? { served: false } : { served: true, matched: [], page: emptyQueryPage() };
    // The gateway judges every one of these again, those that only move a cursor too.
    return { ...await queryNotes({ folder, candidates, query, stamp, repeat }, sees, folderSees), matched: candidates.map(({ path }) => path) };
  };
}
