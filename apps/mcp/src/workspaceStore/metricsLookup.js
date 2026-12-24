/**
 * The lookup an ask for metric readings opens with (`ws.rows.lookup` with `metrics`, `live/metricsRoute.js`): asked for
 * the metric notes, it answers the notes' props, their sources' props and the lookup of every sheet they name. Those
 * were three calls, each waiting its turn in a busy object: about 10 of the 17 seconds one ask took before its first
 * sheet (production, 2026-12-24).
 *
 * Every note is judged here as `ws.facts` and `ws.rows.lookup` judge it for this reader, and again by the gateway. An
 * answer with no `metrics` (an object from before this, no rules held, facts not served) has the gateway ask as before.
 */

import { metricSheets } from "../orient/metricSheets.js";
import { withLookupBody, withLookupSheets } from "./lookupBody.js";

/**
 * `ws.rows.lookup` by path, with what its caller asked to ride along: a note's Markdown or the sheets' sizes
 * (`lookupBody.js`), or all that `metrics` needs. `own` is this object's own judge, facts and lookup (`serve.js`).
 */
export async function pathLookup(store, fields, { judgeFor, answerFacts, lookUp }) {
  const { rows, members = null, access = null } = store;
  if (fields.metrics !== true) return withLookupSheets(store, withLookupBody(store, lookUp(rows, fields, "path", members, access), fields), fields);
  const none = { rows: [] };
  const judge = judgeFor(rows, fields, members, access);
  if (judge.clearance === null || judge.parsed === null || !Array.isArray(fields.paths)) return none;
  const asked = [];
  const props = [];
  const treeFacts = async (request) => {
    const answer = answerFacts(store, { ...fields, ...request });
    if (answer?.served === true) {
      asked.push(...request.paths);
      props.push(...answer.props);
    }
    return answer;
  };
  const { scope, names } = judge.clearance;
  const { rules, overrides } = judge.parsed;
  const found = await metricSheets({ treeFacts }, scope, rules, overrides, fields.paths.filter((path) => typeof path === "string"), names);
  if (found === null) return none;
  const sheets = { ...fields, paths: found.named, withSheets: true };
  return { ...(found.named.length === 0 ? none : withLookupSheets(store, lookUp(rows, sheets, "path", members, access), sheets)), metrics: { asked, props } };
}
