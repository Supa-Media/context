/**
 * Agent Mail's reads asked of the workspace object (`workspaceStore/mailRows/reads.js`, SUPA-292), for the app's page
 * (`live/mailNotesRoute.js`) and the bots' `fetch` and `search` (`tools/notes/mailRead.js`): one way in for both.
 *
 * Who is asking is taken from the session here and written over whatever the ask carried. The object judges every note
 * by that reader before it counts anything; then every note the answer draws on is judged again here with `canSee`
 * over the rules this session reads. The two can differ only while a rule is changing, and then the whole answer is
 * refused as `behind`, to be asked again: taking rows out of a counted page would leave its counts and cursor hinting
 * at what was taken.
 */

import { canSee } from "../privacy/engine.js";
import { objectReader } from "../store/objectLookup.js";
import { mailRowsOn } from "../workspaceStore/mailRows/switch.js";

/** What an ask may carry, by its kind; nothing about who is asking. */
const FIELDS = Object.freeze({ chats: ["view", "next"], threads: ["chat", "chats", "path", "closed", "next"], thread: ["thread", "path", "next"], asks: ["next"], closed: ["next"], search: ["q", "next"], chat: ["at"], new: ["path", "name", "since"] });

/** The reader's own words for themselves, from the session's actor (`actorFor`). */
export function readerOf(actor, workspaceId) {
  const helper = actor?.helper?.workspaceId === workspaceId && typeof actor?.helper?.bot === "string" ? actor.helper.bot : null;
  const handles = [actor?.name, ...(Array.isArray(actor?.formerNames) ? actor.formerNames : [])].filter((name) => typeof name === "string" && name !== "");
  return { grantId: typeof actor?.grantId === "string" ? actor.grantId : null, helper, handles };
}

/** `page`: it is the app's page that asks, which alone shows what the person put aside (`mailRows/later.js`). What the object is asked for `asked`, as the reader `reader` (`objectReader`) judges; null for no such read. */
export function rowsFields(asked, actor, { judged, workspaceId }, page = false) {
  if (!Object.hasOwn(FIELDS, asked.ask)) return null;
  const carried = Object.fromEntries(FIELDS[asked.ask].filter((key) => asked[key] !== undefined).map((key) => [key, asked[key]]));
  return { ...carried, ask: asked.ask, ...(page ? { page } : {}), ...readerOf(actor, workspaceId), ...judged };
}

/**
 * One ask: `{ answer }` with the object's answer, or `{ refused }`: "not_served" (rows off, or not this workspace's or
 * reader's to ask), "behind" or "failed" (ask again in a moment), "invalid" or "not_found".
 *
 * @param {object} store the request's store
 * @param {object} actor `actorFor(session)`
 * @param {{ ask: string }} asked
 * @param {{ scope: string, rules: any, overrides: any, names: Iterable<string> }} access as the session's rules read
 * `ahead` is this same question's answer where it went out before the store was open (`rowsAhead.js`), or null.
 */
export async function askMailRows(store, actor, asked, { scope, rules, overrides, names }, { again = (read) => read(), ahead = () => null, page = false } = {}) {
  if (!Object.hasOwn(FIELDS, asked.ask)) return { refused: "invalid" };
  // Off, nothing is asked of the object: mail costs what it did.
  if (!mailRowsOn(store?.env)) return { refused: "not_served" };
  if (store?.objectReading?.behind === true) return { refused: "behind" };
  const reader = objectReader(store?.objectReading ?? {});
  if (reader === null || typeof reader.client.mailRows?.ask !== "function") return { refused: "not_served" };
  const { client, settledBehind, workspaceId } = reader;
  const fields = rowsFields(asked, actor, reader, page);
  const early = (await ahead(fields, workspaceId)) ?? null;
  // One that failed, or came while a change was landing, is asked again now.
  const answer = early !== null && early.behind !== true ? early : await again(() => client.mailRows.ask(fields)).catch(() => null);
  if (answer === null) return { refused: "failed" };
  if (settledBehind(answer)) return { refused: "behind" };
  if (answer.served !== true) return { refused: "not_served" };
  if (answer.error !== undefined) return { refused: "invalid" };
  if (answer.found === false) return { refused: "not_found" };
  const { served: _served, behind: _behind, notes, ...rest } = answer;
  for (const path of Object.values(notes ?? {})) {
    if (typeof path === "string" && canSee(path, scope, rules, overrides, names)) continue;
    console.log(JSON.stringify({ event: "mail_rows_judged_apart", workspaceId, ask: asked.ask }));
    return { refused: "behind" };
  }
  return { answer: rest };
}
