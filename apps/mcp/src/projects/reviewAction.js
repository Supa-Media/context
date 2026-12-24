/**
 * The `project_authority` side of position reviews (SUPA-236; store and rules in `workspaceStore/positionReviews.js`).
 * The gateway names who acts, from the session it already verified (`authorityAction.js` `identify`): the signed-in
 * person, or the bots this connection is bound as. Nothing in the arguments can name another principal.
 *
 * - `request` `{position, topic, revision, require: [{position} | {person} | {any: [...]}], holds?, reserved?, note?, thread?}`:
 *   ask positions (`pos-N` or a slug alias) to review; `person` names the human position a personal sign-off is from.
 *   With `area` and `decision`, the request is made under that policy (`loadDecisionPolicy`, read as the caller): once a
 *   revision waits its `escalate_after`, each unmet position requirement also goes to the nearest held human above.
 * - `vote` `{id: "rv-…", position, revision, outcome: approve | changes | decline, under?, key?}`: decide as the
 *   position's holder, or as its assistant `under` a power (`routine`, `personal`); `key` makes a retry safe.
 * - `revise` `{id, revision}`: the requester posts a new revision; what was approved reopens, signatures stay.
 * - `withdraw` `{id}`: the requester withdraws a review not yet decided; nothing more is owed, signatures and holds stay.
 *   `note` (a note path) and `thread` (a thread in it) say what is reviewed; the requester must be able to open the note.
 * - `read` `{id}`: the review, for someone in it; its `note` and `thread` only when the reader can open that note. `chart` with `position` lists the reviews that position works now.
 */
import { ensure } from "./authorityChart.js";
import { parsePolicy } from "./approvalPolicy.js";
import { loadDecisionPolicy } from "./decisionPolicy.js";

export const REVIEW_ACTIONS = new Set(["request", "revise", "withdraw"]);
export const isReviewId = (id) => typeof id === "string" && /^rv-[a-f0-9]{32}$/.test(id);
export const touchesReviews = (args) => REVIEW_ACTIONS.has(args?.action) || (["vote", "read"].includes(args?.action) && isReviewId(args?.id));

export async function reviewAction({ client, reader, principal, args }) {
  ensure(!principal.observer && principal.actors.length && typeof client.positionReview === "function");
  const actors = principal.actors;
  const { action } = args;
  if (action === "request") {
    const id = "rv-" + crypto.randomUUID().replaceAll("-", "");
    const { position: as, topic, revision, require, holds, reserved, area, decision, note, thread } = args;
    if (note !== undefined) ensure(await canOpen(client, reader, note));
    let under = {};
    if (area !== undefined || decision !== undefined) {
      // The caller must be able to read the policy it names; the store keeps its name and timeout, never its text.
      const { policyMarkdown } = await loadDecisionPolicy({ client, reader, area, decision });
      under = { policy: `${area}/${decision}`, escalateAfterMs: parsePolicy(policyMarkdown).escalateAfterMs };
    }
    return client.positionReview({ call: "request", actors, as, id, topic, revision, require, holds: holds ?? [], reserved: reserved === true, ...under, ...(note !== undefined ? { note, thread: thread ?? null } : {}) });
  }
  if (action === "revise") return client.positionReview({ call: "revise", actors, id: args.id, revision: args.revision });
  if (action === "withdraw") {
    ensure(isReviewId(args.id));
    return client.positionReview({ call: "withdraw", actors, id: args.id });
  }
  if (action === "read") {
    const seen = await client.positionReview({ call: "view", actors, id: args.id });
    if (seen?.ok !== true || typeof seen.note !== "string" || (await canOpen(client, reader, seen.note))) return seen;
    // A reviewed note this reader can't open: the review still reads, without saying where it points.
    const { note: _note, thread: _thread, ...rest } = seen;
    return rest;
  }
  const { id, position: as, revision, outcome, under, key } = args;
  return client.positionReview({ call: "vote", actors, id, as, revision, outcome, under: under ?? null, key: key ?? null });
}

/** Whether `reader` can open the note at `path`; a failed lookup answers no. */
async function canOpen(client, reader, path) {
  if (typeof path !== "string" || path === "" || typeof client.rows?.lookup !== "function") return false;
  try {
    const row = (await client.rows.lookup({ paths: [path], ...reader }))?.rows?.[0];
    return row?.found === true && row.path === path;
  } catch {
    return false;
  }
}

/** The open reviews `position` works now, added to a `chart` read of that position's inbox. */
export async function reviewsFor({ client, principal }, position) {
  if (principal.observer || !principal.actors.length || typeof client.positionReview !== "function") return undefined;
  const found = await client.positionReview({ call: "inbox", actors: principal.actors, as: position });
  return found?.ok ? found.items : undefined;
}
