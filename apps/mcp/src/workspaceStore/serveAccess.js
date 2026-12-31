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
 * - `ws.access.edit` `{userId, path}` → `{edit}`: whether a live workspace `member` holds an edit grant on the row
 *   governing `path`, from the rows this object holds now (`rowNames.js` `mayEdit`). The gateway's member write door
 *   asks it; anything it cannot answer from `object` homes and an access set held is `false`.
 */

import { ACCESS_HOMES } from "./access.js";
import { HOMES } from "./api.js";
import { waitForMarks } from "./marks.js";
import { settleStore } from "./pageCopies.js";
import { catchUpPush } from "./pushBehind.js";
import { AUDIENCES, WorkspaceRowRefused } from "./rows.js";
import { trashCovers } from "./trashCovers.js";

export const MEMBER_EDIT_OP = "ws.access.edit";

/**
 * Keep a push's access set, record how its rendering compares with the push's rules, and lay over both what this object
 * did that the push had not seen (`pushBehind.js`). `readAt`: when the control plane read it. `rulesKept`: whether the
 * rules sent with it were kept, which they may be where the set is not. `asks` in the answer: a fresh push was asked
 * for, so a flush is owed. Inside the transaction.
 */
function applyAccess(store, set, rulesByAudience, { now = Date.now(), readAt = 0, rulesKept = false, workspaceId = null } = {}) {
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
    kept = refused;
  }
  if (!kept.kept) {
    if (rulesKept) catchUpPush(store, null, readAt, now);
    return kept;
  }
  store.access.apart.pushedSet(set.rows, readAt);
  // Compared at the paths it was sent with: where a row stands here now is this object's doing, not a difference.
  const parity = store.access.check(set, rulesByAudience ?? {}, now, { asSent: true });
  store.access.recordParity(parity, now);
  const wanted = catchUpPush(store, parity, readAt, now);
  if (store.sql) trashCovers(store.sql).settle();
  if (!wanted) store.mirror?.pushSettled?.();
  const asks = wanted && workspaceId !== null && store.mirror?.askPush?.(workspaceId, set.version, now) === true;
  return { ...kept, parity, ...(asks ? { asks } : {}) };
}

/** Keeps the rows a push's call names and removes those it says are gone. `before`: where they were here, for `accessOfPush`. */
export function keepPushRows(store, fields) {
  const named = Array.isArray(fields.rows) ? fields.rows : [];
  const gone = Array.isArray(fields.removed) ? fields.removed : [];
  const before = store.access?.apart.before(named.map((row) => row?.id)) ?? null;
  const kept = named.length > 0 ? store.rows.put(named).kept : 0;
  const removed = gone.length > 0 ? store.rows.remove(gone, fields.at).removed : 0;
  if (removed > 0) store.access?.apart.removed(gone);
  return { kept, removed, before };
}

/**
 * What a push's call (`ws.apply`) says of access, or null: the set its rules were rendered from, kept and checked
 * against the rules now held (this call's, or its first call's), or, where it carries rules and no set (a push in
 * several calls sends its set with the last), those rules caught up alone. `rules` is what keeping its rules answered.
 * `before`: what `keepPushRows` said. Then the originals of converted pages follow what it did to their notes
 * (`pageCopies.js`); `asks` where a flush is owed. Inside the transaction.
 */
export function accessOfPush(store, fields, rules, before = null) {
  const access = keepAccess(store, fields, rules, before);
  // Rules ahead of their set, or a set this object refused, say nothing yet of who an original should follow.
  const rulesKept = Object.values(rules).some((rule) => rule.kept);
  if (!store.pageCopies || (access === null ? rulesKept : access.kept !== true)) return access;
  return settleStore(store, Date.now()).changes.length === 0 ? access : { ...access, asks: true };
}

function keepAccess(store, fields, rules, before = null) {
  const readAt = Number(fields.at) || 0;
  if (before !== null) store.access.apart.pushed(fields.rows ?? [], readAt, before);
  const rulesKept = Object.values(rules).some((rule) => rule.kept);
  if (fields.access === undefined) {
    if (rulesKept && store.access) catchUpPush(store, null, readAt, Date.now());
    return null;
  }
  const held = { member: store.rows.rules("member"), guest: store.rows.rules("guest") };
  return applyAccess(store, fields.access, held, { readAt, rulesKept, workspaceId: typeof fields.workspaceId === "string" ? fields.workspaceId : null });
}

/** One of the calls above, or null for any other op. */
export async function accessCall(store, op, fields) {
  if (op !== "ws.access.check" && op !== "ws.access.state" && op !== "ws.access.render" && op !== MEMBER_EDIT_OP) return null;
  if (!store.access) {
    if (op === MEMBER_EDIT_OP) return Response.json({ edit: false });
    throw new WorkspaceRowRefused("this object keeps no access rows");
  }
  switch (op) {
    case MEMBER_EDIT_OP: {
      // A narrowing the control plane took and this object has not pushed yet: wait for its push, and if it is still
      // open answer no (`grantView.js` waits the same way; `marks.js`). A member's save must not judge by older rows.
      if (await waitForMarks(store.marks ?? null)) return Response.json({ edit: false });
      const member = typeof fields.userId === "string" && store.members ? store.members.member(fields.userId) : null;
      const edit =
        member !== null &&
        store.members.home() === ACCESS_HOMES.OBJECT &&
        store.rows?.home() === HOMES.OBJECT &&
        typeof fields.path === "string" &&
        typeof store.members.rowGrants?.mayEdit === "function" &&
        store.members.rowGrants.mayEdit(member, fields.path) === true;
      return Response.json({ edit });
    }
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
