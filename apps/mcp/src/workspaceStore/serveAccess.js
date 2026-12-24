/**
 * The workspace object's grant-row calls (`workspaceStore/accessRows.js`).
 *
 * - `ws.apply` with `access`: the push's whole access set, kept in the push's transaction and checked against the
 *   rules the same push carried; the answer is recorded for `ws.access.state`.
 * - `ws.access.check` `{access, rules: {member?, guest?}, held?}`: the same check from a set the caller sends, kept nowhere
 *   (the production dry run, which changes nothing in the object). With `held: true` the answer also carries `held`:
 *   the same rules compared with what this object renders from the set it already holds (the rows its binding judges
 *   by), or `{skipped: "none"}` before its first set. The held answer also says how it was made, in counts only:
 *   `minted` (the last access version this object minted itself, or null), `rows` and `pending` (how many it holds),
 *   so a held set that differs at Convex's own version can be told apart from one a push left behind.
 * - `ws.access.state` → `{version, rows, parity}`.
 * - `ws.access.render` `{audience}` → `{rules}`: the rules rendered from the held set, for a parity read. Nothing
 *   judges a read by them yet.
 */

import { catchUpPush } from "./pushBehind.js";
import { AUDIENCES, WorkspaceRowRefused } from "./rows.js";

/**
 * Keep a push's access set, record how its rendering compares with the push's rules, and lay over both what this object
 * did that the push had not seen (`pushBehind.js`). `readAt`: when the control plane read it. Inside the transaction.
 */
export function applyAccess(store, set, rulesByAudience, now = Date.now(), readAt = 0) {
  if (!store.access) return { kept: false, refused: "this object keeps no access rows" };
  // Never refuses the push it rides on: the rows and rules it carries are what reads are judged by today, and a set
  // this object will not keep is a finding for the parity report, not a reason to leave the workspace behind.
  let kept;
  try {
    kept = store.access.put(set);
  } catch (error) {
    if (!(error instanceof WorkspaceRowRefused)) throw error;
    const refused = { kept: false, refused: error.message };
    store.access.recordParity(refused, now);
    return refused;
  }
  if (!kept.kept) return kept;
  // Compared at the paths it was sent with: where a row stands here now is this object's doing, not a difference.
  const parity = store.access.check(set, rulesByAudience ?? {}, now, { asSent: true });
  store.access.recordParity(parity, now);
  catchUpPush(store, parity, readAt, now);
  return { ...kept, parity };
}

/** One of the calls above, or null for any other op. */
export function accessCall(store, op, fields) {
  if (op !== "ws.access.check" && op !== "ws.access.state" && op !== "ws.access.render") return null;
  if (!store.access) throw new WorkspaceRowRefused("this object keeps no access rows");
  switch (op) {
    case "ws.access.check": {
      const rules = fields.rules ?? {};
      const answer = store.access.check(fields.access, rules);
      if (fields.held !== true) return Response.json(answer);
      const held = store.access.set();
      if (held === null) return Response.json({ ...answer, held: { skipped: "none" } });
      const made = { minted: store.access.minted(), rows: held.rows.length, pending: (held.pending ?? []).length };
      return Response.json({ ...answer, held: { ...store.access.check(held, rules), ...made } });
    }
    case "ws.access.state":
      return Response.json({ version: store.access.version(), rows: store.access.count(), parity: store.access.parity() });
    case "ws.access.render": {
      const audience = fields.audience ?? "member";
      if (!AUDIENCES.has(audience)) throw new WorkspaceRowRefused("not an audience");
      return Response.json({ rules: store.access.render(audience) });
    }
    default:
      return null;
  }
}
