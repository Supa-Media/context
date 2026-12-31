// A question about the notes an app's offered index holds (`packages/sdk/offers.js`), read the same way at both ends:
// the gateway checks it, and the workspace object answers it. It may name offered columns only, and has to give the
// exact value of one the app offers as a filter, so it costs the rows it finds.
import { checkedQuery } from "../../../../packages/sdk/queryNotes.js";

/** `{query, field, value}`, or null for a question the offer doesn't answer. `query` holds to what the index covers. */
export function offerQuestion(offered, input) {
  let query;
  try {
    query = checkedQuery(input);
  } catch {
    return null;
  }
  const { where, sort, select, limit, app } = query;
  if (query.aggregate || query.linksTo || query.diagnose || query.cursor || !select?.length) return null;
  const named = [...Object.keys(where), ...Object.keys(sort), ...select];
  if (!named.every((name) => offered.columns.includes(name)) || Object.keys(where).length > 11) return null;
  const field = offered.filter.find((name) => typeof where[name]?.eq === "string");
  if (field === undefined) return null;
  const covers = offered.where.op === "present" ? { exists: true } : { eq: offered.where.value };
  return { field, value: where[field].eq, query: { ...(app ? { app } : {}), where: { ...where, [offered.where.field]: covers }, sort, select, limit } };
}
